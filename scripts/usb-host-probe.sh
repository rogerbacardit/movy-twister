#!/usr/bin/env bash
# usb-host-probe.sh — can the Move's Linux side drive a sound card on USB-C?
# Phase 0 of plans/2026-12-29-usb-multichannel-audio.md; what it does and why is
# in scripts/usb-host/probe.py, its self-test in scripts/usb-host/test_probe.py.
#
#   scripts/usb-host-probe.sh check   [host]   read-only; Movy can keep playing
#   scripts/usb-host-probe.sh run     [host]   the test, ~2 min. Restarts Movy twice
#   scripts/usb-host-probe.sh restore [host]   everything back by hand
#   scripts/usb-host-probe.sh log     [host]   watch again after a dropped Wi-Fi
#
# Over Wi-Fi and with NOTHING in USB-C: the test takes the USB link down.
set -euo pipefail
cd "$(dirname "$0")/.."
ACT="${1:-check}" H="${2:-move.local}" D=/data/UserData/movy-usbhost
r() { ssh -o ConnectTimeout=5 "root@$H" "$@"; }

follow() {
    r "tail -n +1 -f $D/log & T=\$!; n=0
       while ! grep -q ' END\$' $D/log && [ \$n -lt 330 ]; do sleep 1; n=\$((n + 1)); done
       sleep 1; kill \$T"
}

case "$ACT" in
    check) r "python3 - check" <scripts/usb-host/probe.py ;;
    log) follow ;;
    run | restore)
        r "mkdir -p $D && rm -f $D/*.txt && : >$D/log"
        scp -q scripts/usb-host/probe.py "root@$H:$D/probe.py"
        # Detached: a dropped Wi-Fi must not stop the half that puts things back.
        # One plain command: a list (cd … && …) in the background would keep
        # this ssh open until the end, and the cue to play would come too late.
        r "setsid nohup python3 $D/probe.py $ACT >>$D/log 2>&1 </dev/null &"
        follow
        if [ "$ACT" = run ]; then
            OUT="docs/standalone/usb-host-probe/$(date +%F-%H%M)"
            mkdir -p "$OUT"
            scp -q "root@$H:$D/*.txt" "root@$H:$D/log" "$OUT/" || true
            echo "saved in $OUT"
        fi
        ;;
    *) sed -n '2,11p' "$0"; exit 2 ;;
esac
