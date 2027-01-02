set -eu
umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Synthetic Observer CA' -keyout ca.key -out ca.pem >/dev/null 2>&1
for name in peer client; do
  if [ "$name" = client ]; then
    openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 -out "$name.key" >/dev/null 2>&1
    openssl req -new -key "$name.key" -subj "/CN=$name" -out "$name.csr" >/dev/null 2>&1
  else
    openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$name" -keyout "$name.key" -out "$name.csr" >/dev/null 2>&1
  fi
  if [ "$name" = peer ]; then printf 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n'; else printf 'extendedKeyUsage=clientAuth\n'; fi > usage
  openssl x509 -req -in "$name.csr" -CA ca.pem -CAkey ca.key -CAcreateserial -out "$name.pem" -days 1 -extfile usage >/dev/null 2>&1
done
openssl pkcs12 -export -out client.p12 -inkey client.key -in client.pem -certfile ca.pem -passout pass:lab-only
