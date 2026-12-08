#!/bin/sh
# Runs Levelstone's daily job on CRON_SCHEDULE (default 09:17 every day).
set -eu
cat > /run-job.sh <<JOB
#!/bin/sh
echo "\$(date -Iseconds) daily job:"
wget -q -O - --header "Authorization: Bearer ${CRON_SECRET}" --timeout=600 http://app:3000/api/cron/cleanup || echo "daily job failed"
echo
JOB
chmod 700 /run-job.sh
echo "${CRON_SCHEDULE} sh /run-job.sh >> /proc/1/fd/1 2>&1" > /etc/crontabs/root
echo "daily job scheduled: ${CRON_SCHEDULE} (UTC)"
exec crond -f -l 8
