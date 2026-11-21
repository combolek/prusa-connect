#!/bin/bash -x

set -e

ssh -t prusa@vapor systemctl --user stop   prusa-connect
scp -p bin/server prusa@vapor:bin/
ssh -t prusa@vapor systemctl --user start  prusa-connect
ssh -t prusa@vapor systemctl --user status prusa-connect
