#!/bin/bash
# Node type 3 (light): the lightnode syncs receipts from the justitia fullnode (47768),
# decodes the trace-contract events and serves /simple/blockheight + /trace/getTraceInfo/{id}.
# It must run from the repo root: the event decoder loads src/main/java/.../source.abi by a relative path.
PIDFILE=/root/lightnode-run/lightnode.pid
if [ -f "$PIDFILE" ]; then kill -9 "$(cat "$PIDFILE")" 2>/dev/null; sleep 2; fi
cd /root/light_node_Justitia || exit 1
setsid nohup java -jar target/lightnode-0.0.1-SNAPSHOT.jar \
  --Full_Node=http://127.0.0.1:47768 \
  --LevelDB_filePath=/root/lightnode-run/db/lightNode \
  --traceContrantAddress=0xf0ea05f9ce1c373c1049372f401885595d63aefc \
  --spring.redis.password=123456 --spring.redis.host=127.0.0.1 --spring.redis.port=6379 \
  > /var/log/lightnode.log 2>&1 < /dev/null &
echo $! > "$PIDFILE"
echo "lightnode started pid=$(cat $PIDFILE)"
