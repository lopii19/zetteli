FROM --platform=$BUILDPLATFORM golang:1.27.5 AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags=-s -o /zetteli ./app

FROM gcr.io/distroless/static-debian13:nonroot
LABEL org.opencontainers.image.source=https://github.com/lopii19/zetteli
COPY --from=build /zetteli /zetteli
EXPOSE 8080
ENTRYPOINT ["/zetteli"]
