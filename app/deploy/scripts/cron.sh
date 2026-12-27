#!/bin/sh
# Runs Levelstone's daily job on CRON_SCHEDULE (default 09:17 every day), and the quick job
# (Square sales into Stock, stock alerts, weather) on OFTEN_SCHEDULE (default every 15 minutes).
set -eu
cat > /run-job.sh <<JOB
#!/bin/sh
echo "\$(date -Iseconds) daily job:"
wget -q -O - --header "Authorization: Bearer ${CRON_SECRET}" --timeout=600 http://app:3000/api/cron/cleanup || echo "daily job failed"
echo
JOB
cat > /run-often.sh <<JOB
#!/bin/sh
wget -q -O /dev/null --header "Authorization: Bearer ${CRON_SECRET}" --timeout=300 http://app:3000/api/cron/often || echo "\$(date -Iseconds) quick job failed"
JOB
chmod 700 /run-job.sh /run-often.sh
{
  echo "${CRON_SCHEDULE} sh /run-job.sh >> /proc/1/fd/1 2>&1"
  echo "${OFTEN_SCHEDULE:-*/15 * * * *} sh /run-often.sh >> /proc/1/fd/1 2>&1"
} > /etc/crontabs/root
echo "daily job scheduled: ${CRON_SCHEDULE} (UTC); quick job: ${OFTEN_SCHEDULE:-*/15 * * * *}"
exec crond -f -l 8
