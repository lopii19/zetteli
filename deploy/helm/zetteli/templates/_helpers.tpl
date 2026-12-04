{{- define "zetteli.selectorLabels" -}}
app.kubernetes.io/name: zetteli
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "zetteli.labels" -}}
{{ include "zetteli.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | quote }}
{{- end }}

{{- define "zetteli.dbSecret" -}}
{{ .Values.postgres.existingSecret | default (printf "%s-db-app" .Release.Name) }}
{{- end }}
