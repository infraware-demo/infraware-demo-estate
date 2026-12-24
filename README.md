# infraware-demo-estate

The Git side of a demo Kubernetes estate. Everything here is sample data: the services sell nothing and hold nothing real.

| Path | What it holds | How it reaches the cluster |
| --- | --- | --- |
| `apps/checkout-api/` | The manifests of `checkout-api` in namespace `payments`, one object per file, plain YAML | Argo CD reads `main` once a minute and applies it, with self-heal and prune: a change made on the cluster by hand is put back |
| `charts/shop/` | The chart of `shop`: `storefront`, `cart`, `payments-stub` and `loadgen` in namespace `shop`. Its values are `charts/shop/values.yaml` | `helm upgrade` of release `shop`, started from the cluster's side, by an identity that may write in namespace `shop` only |
| `.github/workflows/helm-upgrade.yml` | The checks of the shop's pipeline: the chart lints and renders with its values file | It does not: the cluster admits no GitHub runner, and the workflow holds no credential |

## Changing something

Open a pull request against `main`. It needs one review. Once it is merged, Argo CD applies a change of `apps/` within about two minutes; a change of `charts/shop/` waits for the next upgrade, which runs

```bash
helm upgrade shop charts/shop --namespace shop -f charts/shop/values.yaml --server-side=true --force-conflicts
```

That upgrade writes every field the chart renders, so a value changed by hand on the cluster goes back to the file's.

`apps/checkout-api/` stays plain YAML directly in the folder: no Helm chart, no kustomization, no subfolder. Each value is written in one place, for example the memory limit and `CACHE_MAX_ENTRIES` in `deployment.yaml`. When `server.mjs` in `configmap.yaml` changes, update `checksum/server` in `deployment.yaml` with its sha256, so the pods roll.

`charts/shop/` stays a plain chart: no symlink, no submodule, no packaged subchart. Each service's memory limit is one value, for example `cart.resources.limits.memory`.

No secret belongs here. The repository is public.
