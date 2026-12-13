#!/bin/sh
# Stockage objet S3 local (SeaweedFS) pour DiaVault — développement uniquement.
# Identifiants lus dans l'environnement (.env), bucket privé créé au démarrage.
set -eu

cat > /tmp/s3.json <<EOF
{
  "identities": [
    {
      "name": "diabrain-api",
      "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Admin", "Read", "Write", "List", "Tagging"]
    }
  ]
}
EOF

weed server -dir=/data -ip.bind=0.0.0.0 -s3 -s3.port=8333 -s3.config=/tmp/s3.json &
SERVER_PID=$!

until echo "s3.bucket.list" | weed shell -master=localhost:9333 >/dev/null 2>&1; do sleep 1; done
echo "s3.bucket.create -name ${S3_BUCKET}" | weed shell -master=localhost:9333 || true

wait "$SERVER_PID"
