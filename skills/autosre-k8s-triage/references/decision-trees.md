# Kubernetes and container platform decision trees

All commands are read-only unless marked **MUTATING**. Replace `NS`, `POD`, `CONTAINER`, `NAME`.

---

## 1. CrashLoopBackOff

The container starts, exits, and kubelet restarts it with exponential back-off (10 s, 20 s, 40 s … capped at 5 min).

```
kubectl describe pod POD -n NS   → Last State: Terminated, Reason, Exit Code
kubectl logs POD -n NS -c CONTAINER --previous --tail=200
```

```
Exit code?
├─ 137 + Reason OOMKilled ............ go to §2 OOMKilled
├─ 137/143 + events "Liveness probe failed" → go to §5 Probes (kubelet is killing a live app)
├─ 127/126 ............................ command or binary missing/not executable
│     check: image entrypoint vs `command`/`args`; distroless images have no shell (`sh -c` fails);
│     arch mismatch ("exec format error") → image built for amd64 running on arm64 nodes or vice versa
├─ 0 .................................. process finished; Deployment expects a long-running process
│     check: command runs a one-shot script; server started in background (`&`) then shell exits;
│     use a Job/CronJob for one-shot work
└─ 1/2/other .......................... application error: read --previous logs
      ├─ missing env var / config file / secret → compare env/volumes with what the app expects
      ├─ cannot connect to DB/queue/upstream → dependency down, wrong host, NetworkPolicy, DNS (§6)
      ├─ permission denied → securityContext runAsUser/readOnlyRootFilesystem vs paths the app writes
      ├─ port already in use / bind error → two containers on one port; hostNetwork conflicts
      └─ migration/startup task failing → run it as a Job or initContainer with its own logs
```

Empty `--previous` logs: the app crashed before logging; check `describe` for the termination message, increase log verbosity, or check an initContainer (`kubectl logs POD -c INIT_CONTAINER`).

---

## 2. OOMKilled

```
kubectl describe pod POD -n NS | grep -A5 "Last State"     # Reason: OOMKilled
kubectl get pod POD -n NS -o jsonpath='{.spec.containers[*].resources}'
kubectl top pod POD -n NS --containers
```

```
Container limit hit (Reason: OOMKilled on the container)?
├─ Usage grows steadily until the kill (leak pattern on the memory graph)
│     → memory leak; capture a heap profile in staging; restart loops only mask it
├─ Usage spikes on specific requests/jobs (big payloads, batch sizes)
│     → bound the work (streaming, pagination, batch size); then size the limit
├─ Runtime heap not aligned with the limit
│     JVM: use -XX:MaxRAMPercentage=75 (container-aware) instead of a fixed -Xmx above the limit
│     Node: --max-old-space-size below the limit (leave about 25% headroom for non-heap memory)
│     Go: set GOMEMLIMIT a bit below the limit
└─ Limit simply too low for steady-state usage → raise the limit; set request close to real usage
Node-level OOM / eviction (Evicted pods, node MemoryPressure)?
      → requests far below real usage overcommit the node; set requests realistically; check other pods on the node
```

Exit 137 **without** `OOMKilled`: a liveness kill or a shutdown longer than `terminationGracePeriodSeconds`. Check events and the preStop hook.

---

## 3. ImagePullBackOff / ErrImagePull

```
kubectl describe pod POD -n NS     # Events: Failed to pull image "...": <reason>
```

| Event text | Cause | Fix |
|---|---|---|
| `manifest unknown`, `not found` | Tag or digest does not exist (typo, CI never pushed, wrong registry path) | Verify the tag in the registry; prefer immutable tags or digests |
| `unauthorized`, `authentication required`, `denied` | Private registry without `imagePullSecrets`, expired token (ECR tokens last 12 h), wrong service account | Attach a pull secret or workload identity; refresh the credential helper |
| `toomanyrequests` | Docker Hub rate limit | Authenticated pulls, mirror or pull-through cache |
| `no matching manifest for linux/arm64` | Image not built for the node architecture | Build multi-arch images or pin the node selector to the right arch |
| `i/o timeout`, `dial tcp` | Node cannot reach the registry (egress, NAT, private endpoint, proxy) | Check node egress, VPC endpoints, firewall rules |
| `x509: certificate signed by unknown authority` | Private registry with a custom CA | Add the CA to node trust or containerd config |

Check pull secrets exist without printing them: `kubectl get secret NAME -n NS -o jsonpath='{.type}'` and `kubectl get sa SA -n NS -o jsonpath='{.imagePullSecrets}'`.

---

## 4. Pending

```
kubectl describe pod POD -n NS            # Events: FailedScheduling ... 0/12 nodes are available: ...
kubectl get nodes -o wide ; kubectl describe node NODE | grep -A8 "Allocated resources"
kubectl get pvc -n NS ; kubectl describe resourcequota -n NS
```

Read the `FailedScheduling` message. Each clause maps to a cause:

| Message fragment | Cause | Fix |
|---|---|---|
| `Insufficient cpu` / `Insufficient memory` | Requests larger than any node's free allocatable | Lower requests to real usage, add nodes, check the autoscaler |
| `node(s) had untolerated taint` | Taints (dedicated pools, control plane, `NoSchedule`) | Add a toleration or target another pool |
| `didn't match Pod's node affinity/selector` | `nodeSelector`/affinity labels missing on nodes | Fix labels or the selector |
| `didn't match pod anti-affinity rules` | Required anti-affinity with too few nodes or zones | Use `preferred` anti-affinity or add capacity |
| `pod has unbound immediate PersistentVolumeClaims` | PVC Pending: no StorageClass, zone mismatch, quota | `describe pvc`; use `WaitForFirstConsumer` binding for zonal disks |
| `Too many pods` | Node pod limit (or per-node IP limit on AWS VPC CNI) | More or bigger nodes; prefix delegation |
| `exceeded quota` (in events of the ReplicaSet) | ResourceQuota in the namespace | Raise the quota or lower requests |

Cluster autoscaler not adding nodes: check its logs or status ConfigMap for "max node group size reached", or pods it considers unschedulable everywhere (requests larger than the largest node type).

---

## 5. Probe failures (readiness, liveness, startup)

```
kubectl describe pod POD -n NS | grep -iA3 "probe"
kubectl get endpointslices -n NS -l kubernetes.io/service-name=SVC    # ready pods behind the Service
```

```
Which probe fails?
├─ Readiness → pod is removed from Service endpoints (no traffic), not restarted
│    ├─ wrong path/port/scheme (HTTP vs HTTPS, containerPort vs targetPort) → compare with the app
│    ├─ readiness checks a dependency that is down → every pod goes unready at once: a full outage
│    │     keep readiness about "can I serve", not "is everything downstream healthy"
│    └─ slow warm-up → raise initialDelaySeconds/failureThreshold or add a startupProbe
├─ Liveness → kubelet RESTARTS the container (exit 137/143)
│    ├─ app slow under load or GC pauses → timeoutSeconds too small (default 1 s!)
│    ├─ liveness hits a dependency → dependency blip restarts the whole fleet; liveness should check the process only
│    └─ slow startup killed before ready → add a startupProbe (liveness waits until startup succeeds)
└─ Startup → container killed if not started within failureThreshold × periodSeconds
     → size it to the slowest real startup plus margin
```

Defaults to remember: `periodSeconds: 10`, `timeoutSeconds: 1`, `failureThreshold: 3`, `successThreshold: 1`.

---

## 6. DNS, Service and Ingress routing

Work outward: pod → Service → DNS → Ingress/LoadBalancer → client.

```
kubectl get svc SVC -n NS -o wide                         # selector, ports, type
kubectl get endpointslices -n NS -l kubernetes.io/service-name=SVC
kubectl get pods -n NS -l <selector-from-svc> --show-labels
kubectl get networkpolicy -n NS
kubectl get pods -n kube-system -l k8s-app=kube-dns ; kubectl logs -n kube-system -l k8s-app=kube-dns --tail=100
kubectl get ingress -n NS ; kubectl describe ingress NAME -n NS
```

```
Endpoints empty?
├─ yes → selector does not match pod labels, or no pod is Ready (§5)
└─ no → port mismatch? Service `targetPort` must equal the container's listening port (name or number)
DNS name fails to resolve?
├─ Short name across namespaces: use SVC.NS.svc.cluster.local (or SVC.NS)
├─ CoreDNS pods unhealthy, OOMKilled or throttled → check logs and resources; scale if overloaded
├─ Intermittent 5 s DNS delays → conntrack race on UDP (glibc parallel A/AAAA lookups);
│     mitigate with NodeLocal DNSCache or `single-request-reopen` in dnsConfig options
└─ Slow external lookups → ndots:5 causes several search-domain queries per name;
      use FQDNs with a trailing dot or set dnsConfig ndots: 2 for that workload
Resolves but connection refused/timeouts?
├─ NetworkPolicy default-deny without an allow rule for this source/port
├─ App listens on 127.0.0.1 instead of 0.0.0.0
└─ Ingress: wrong backend service/port, path type mismatch (Prefix vs Exact), TLS secret missing,
   ingress class not set, health check path on the cloud LB failing
```

In-cluster DNS tests need a debug pod (`kubectl run … --rm -it … nslookup`). That is **MUTATING**: it creates a pod, so ask first and use a minimal, trusted image.

---

## 7. CreateContainerConfigError, Evicted, stuck Terminating, rollouts

- **CreateContainerConfigError**: the event names the missing object: `configmap "x" not found`, `secret "y" not found`, or `couldn't find key z`. Check that it exists in the same namespace and the key name matches. Use `optional: true` only when the app tolerates absence.
- **Evicted**: the node was under memory, disk (`ephemeral-storage`) or PID pressure. Look at `describe node` Conditions. Fix requests and limits, log rotation, and emptyDir size limits. Evicted pods stay listed until cleaned up; deleting them is **MUTATING**.
- **Stuck Terminating**: finalizers (`kubectl get pod POD -o jsonpath='{.metadata.finalizers}'`), an unreachable node, or a volume detach hang. Removing finalizers or force-deleting is **MUTATING** and risky for StatefulSets (possible two writers).
- **Rollout stuck**: `kubectl rollout status deploy/NAME -n NS` and look at the newest ReplicaSet's pods; they fail for one of the reasons above. `progressDeadlineSeconds` marks it failed but does not roll back. `kubectl rollout undo` is **MUTATING**.

---

## 8. AWS ECS equivalents

```
aws ecs describe-services --cluster C --services S --query 'services[0].events[:10]'
aws ecs list-tasks --cluster C --service-name S --desired-status STOPPED
aws ecs describe-tasks --cluster C --tasks <arn> --query 'tasks[].{stop:stoppedReason,containers:containers[].{name:name,exit:exitCode,reason:reason}}'
aws logs tail /ecs/S --since 30m
```

| stoppedReason / event | Meaning |
|---|---|
| `Essential container in task exited` | App crash: read the container exit code and logs (same as CrashLoopBackOff) |
| `OutOfMemoryError: Container killed due to memory usage` | Task or container memory hard limit hit (§2) |
| `CannotPullContainerError` | Image or tag missing, ECR permissions on the task execution role, no route to ECR (§3) |
| `Task failed ELB health checks` | Target group health check path, port, timeout or grace period (§5) |
| `ResourceInitializationError: unable to pull secrets` | Execution role lacks Secrets Manager or SSM access, or there is no network path to it |
| `service … was unable to place a task` | No capacity: instance resources, ENI limits, Fargate capacity, subnet IPs (§4) |

## 9. Google Cloud Run equivalents

```
gcloud run services describe S --region R --format='yaml(status.conditions)'
gcloud run revisions list --service S --region R
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="S" AND severity>=ERROR' --freshness=1h --limit=50
```

| Symptom | Cause |
|---|---|
| `The user-provided container failed to start and listen on the port defined by PORT` | App listens on the wrong port or on 127.0.0.1, or crashes at startup; read the revision logs |
| `Memory limit of X MiB exceeded` | Raise memory or bound the work (§2); in-memory file systems count toward memory |
| `Image … not found` / permission denied | Wrong image path, or the service agent lacks Artifact Registry read access |
| 429 / `no available instance` | `max-instances` reached or concurrency too low for the traffic |
| Cold-start latency | Startup work; consider min instances, CPU boost and lazy initialization |
| Startup probe failures | Probe path or port, or startup longer than the probe allows |
