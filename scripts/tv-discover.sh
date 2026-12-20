#!/usr/bin/env bash
# Solo LECTURA: servidores NovaPlay anunciados por mDNS y dispositivos ADB ya autorizados. No instala ni cambia nada.
set -uo pipefail
source "$(dirname "$0")/tv-env.sh"
echo "── NovaPlay (_novaplay._tcp, 4 s) ──"
( dns-sd -B _novaplay._tcp local & P=$!; sleep 4; kill $P ) 2>/dev/null | grep -E "Add|Instance" || true
echo "── Depuración inalámbrica anunciada (4 s) ──"
for t in _adb-tls-pairing._tcp _adb-tls-connect._tcp; do
  ( dns-sd -B $t local & P=$!; sleep 4; kill $P ) 2>/dev/null | grep -E "Add" | sed "s/^/$t  /" || true
done
echo "── adb devices -l ──"
need adb; adb devices -l
