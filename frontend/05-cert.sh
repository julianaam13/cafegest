#!/bin/sh
# Gera, no primeiro arranque, uma pequena autoridade certificadora (CA) local e um certificado do servidor
# assinado por ela. Ficam no volume "certs".
#
# Porquê uma CA e não só um certificado autoassinado? O Firefox mostra sempre "Aviso: potencial risco de
# segurança" para certificados autoassinados. Com uma CA, basta importar UMA vez o ficheiro
# https://localhost:8443/cafegest-ca.crt no navegador (ver README) e o aviso desaparece.
#
# CERT_SAN permite acrescentar nomes/IPs, ex.: CERT_SAN="IP:192.168.1.50,DNS:cafe.lan"
set -eu
[ "${ENABLE_HTTPS:-false}" = "true" ] || { echo "05-cert: modo HTTP, sem certificados."; exit 0; }
DIR=/etc/nginx/certs
mkdir -p "$DIR"
SAN="DNS:localhost,DNS:cafegest.local,IP:127.0.0.1,IP:::1"
[ -n "${CERT_SAN:-}" ] && SAN="$SAN,$CERT_SAN"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT

# 1) CA local (10 anos) - só se ainda não existir, para o utilizador não ter de a importar outra vez
if [ ! -s "$DIR/cafegest-ca.crt" ] || [ ! -s "$DIR/ca.key" ]; then
  echo "05-cert: a gerar a CA local"
  openssl req -x509 -newkey rsa:3072 -nodes -days 3650 \
    -keyout "$DIR/ca.key" -out "$DIR/cafegest-ca.crt" \
    -subj "/CN=CafeGest Local CA/O=CafeGest" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "subjectKeyIdentifier=hash"
  rm -f "$DIR/cafegest.crt" "$DIR/cafegest.key"   # certificados antigos (autoassinados) deixam de servir
fi

# 2) Certificado do servidor, assinado pela CA. Renova-se sozinho se faltar ou se acabar em menos de 30 dias.
if [ -s "$DIR/cafegest.crt" ] && [ -s "$DIR/cafegest.key" ] && openssl x509 -in "$DIR/cafegest.crt" -noout -checkend 2592000 >/dev/null 2>&1; then
  echo "05-cert: certificado válido, a usar o existente."
  exit 0
fi
echo "05-cert: a gerar o certificado do servidor ($SAN)"
openssl req -newkey rsa:2048 -nodes -keyout "$DIR/cafegest.key" -out "$T/server.csr" -subj "/CN=localhost/O=CafeGest"
cat > "$T/server.ext" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$SAN
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
EXT
openssl x509 -req -in "$T/server.csr" -CA "$DIR/cafegest-ca.crt" -CAkey "$DIR/ca.key" -CAcreateserial \
  -days 397 -sha256 -extfile "$T/server.ext" -out "$T/server.crt"

# O nginx apresenta o certificado do servidor + a CA (cadeia completa)
cat "$T/server.crt" "$DIR/cafegest-ca.crt" > "$DIR/cafegest.crt"
chmod 600 "$DIR/cafegest.key" "$DIR/ca.key"
chmod 644 "$DIR/cafegest-ca.crt" "$DIR/cafegest.crt"
