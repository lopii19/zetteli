{{- define "ration.selectorLabels" -}}
app.kubernetes.io/name: ration
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "ration.labels" -}}
{{ include "ration.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | quote }}
{{- end }}

{{- define "ration.dbSecret" -}}
{{ .Values.postgres.existingSecret | default (printf "%s-db-app" .Release.Name) }}
{{- end }}
