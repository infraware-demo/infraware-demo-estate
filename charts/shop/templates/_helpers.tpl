{{/* An image by digest, from under the mirror when one is set. */}}
{{- define "shop.image" -}}
{{- $i := index .Values.images .name -}}
{{- if not $i.digest }}{{ fail (printf "images.%s.digest is required (images by digest)" .name) }}{{ end -}}
{{- with .Values.mirror }}{{ . }}/{{ end }}{{ $i.repository }}@{{ $i.digest }}
{{- end }}

{{- define "shop.podSecurity" -}}
automountServiceAccountToken: false
securityContext:
  runAsNonRoot: true
  runAsUser: {{ .uid }}
  runAsGroup: {{ .uid }}
  {{- if .fsGroup }}
  fsGroup: {{ .fsGroup }}
  {{- end }}
  seccompProfile: {type: RuntimeDefault}
{{- end }}

{{- define "shop.containerSecurity" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities: {drop: [ALL]}
{{- end }}

{{- define "shop.dns" -}}
- to:
    - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
      podSelector: {matchLabels: {k8s-app: kube-dns}}
  ports: [{port: 53, protocol: UDP}, {port: 53, protocol: TCP}]
{{- end }}

{{/* One of the shop's Node services: the script from app/ on the distroless
Node image, its Service on 8080 (or `port`). A service's values may slow its rollout down:
`readinessDelaySeconds` before a new pod is asked whether it is ready, `minReadySeconds`
before a ready one counts as available. values.yaml sets neither. */}}
{{- define "shop.node" -}}
{{- $v := .v }}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .name }}
  namespace: {{ .root.Release.Namespace }}
  labels: {app: {{ .name }}, app.kubernetes.io/part-of: shop}
spec:
  replicas: {{ $v.replicas | default 1 }}
  revisionHistoryLimit: 5
  selector:
    matchLabels: {app: {{ .name }}}
  strategy:
    type: RollingUpdate
    rollingUpdate: {maxSurge: 1, maxUnavailable: 0}
  {{- with $v.minReadySeconds }}
  minReadySeconds: {{ . }}
  {{- end }}
  template:
    metadata:
      labels: {app: {{ .name }}, app.kubernetes.io/part-of: shop}
      annotations:
        checksum/app: {{ .root.Files.Get (printf "app/%s" .script) | cat (.root.Files.Get "app/http.mjs") | sha256sum | trunc 16 | quote }}
    spec:
      {{- include "shop.podSecurity" (dict "uid" 65532) | nindent 6 }}
      {{- with .root.Values.imagePullSecrets }}
      imagePullSecrets: {{ toJson . }}
      {{- end }}
      containers:
        - name: {{ .name }}
          image: {{ include "shop.image" (dict "Values" .root.Values "name" "node") }}
          imagePullPolicy: IfNotPresent
          args: [/app/{{ .script }}]
          env: {{- toYaml .env | nindent 12 }}
          ports: [{name: http, containerPort: {{ .port | default 8080 }}}]
          {{- if .probes }}
          readinessProbe:
            httpGet: {path: /healthz, port: http}
            periodSeconds: 5
            {{- with $v.readinessDelaySeconds }}
            initialDelaySeconds: {{ . }}
            {{- end }}
          livenessProbe:
            httpGet: {path: /healthz, port: http}
            periodSeconds: 10
            failureThreshold: 3
          {{- end }}
          resources: {{- toYaml $v.resources | nindent 12 }}
          {{- include "shop.containerSecurity" . | nindent 10 }}
          volumeMounts: [{name: app, mountPath: /app, readOnly: true}]
      volumes:
        - name: app
          configMap: {name: shop-app}
---
apiVersion: v1
kind: Service
metadata:
  name: {{ .name }}
  namespace: {{ .root.Release.Namespace }}
  labels: {app: {{ .name }}, app.kubernetes.io/part-of: shop}
spec:
  selector: {app: {{ .name }}}
  ports: [{name: http, port: {{ .port | default 8080 }}, targetPort: http}]
{{- end }}
