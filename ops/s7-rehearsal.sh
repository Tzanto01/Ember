#!/usr/bin/env bash
# Release rehearsal for steps 3 and 4 (S7): restores a copy of emberdb into the scratch database ember_s7 inside
# homeserver-postgres, migrates it through the rehearsal test, writes an aggregate-only report, then drops the copy and the
# temporary role. Production emberdb is only read (pg_dump). Run from the repository root on the homeserver.
set -euo pipefail

report="${1:-/tmp/ember-s7-report.json}"
pw="$(openssl rand -hex 24)"
pg() { docker exec -i homeserver-postgres psql -v ON_ERROR_STOP=1 -U finvarex "$@"; }

cleanup() {
  pg -d postgres -c 'DROP DATABASE IF EXISTS ember_s7 WITH (FORCE)' >/dev/null
  pg -d postgres -c 'DROP ROLE IF EXISTS s7_probe' >/dev/null
  echo "Scratch database and role removed."
}
trap cleanup EXIT

pg -d postgres -c 'DROP DATABASE IF EXISTS ember_s7 WITH (FORCE)' >/dev/null
pg -d postgres -c 'DROP ROLE IF EXISTS s7_probe' >/dev/null
docker exec homeserver-postgres sh -c 'createdb -U finvarex ember_s7 && pg_dump -U finvarex -Fc emberdb | pg_restore -U finvarex -d ember_s7 --no-owner --no-privileges'
echo "Copy restored into ember_s7."

pg -d ember_s7 -v pw="$pw" <<'SQL' >/dev/null
CREATE ROLE s7_probe LOGIN PASSWORD :'pw';
ALTER DATABASE ember_s7 OWNER TO s7_probe;
ALTER SCHEMA public OWNER TO s7_probe;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
  LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO s7_probe', r.relname);
  END LOOP;
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind = 'S'
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i'))
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO s7_probe', r.relname);
  END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO s7_probe', r.sig);
  END LOOP;
END $$;
SQL
echo "Temporary role s7_probe owns ember_s7."

host="$(docker inspect homeserver-postgres --format '{{(index .NetworkSettings.Networks "homeserver-net").IPAddress}}')"
EMBER_S7_CONNECTION="Host=$host;Database=ember_s7;Username=s7_probe;Password=$pw;Command Timeout=900" \
EMBER_S7_REPORT="$report" \
  nice -n 15 dotnet test tests/Ember.Tests -m:2 --filter "FullyQualifiedName~RestoreRehearsal" -- RunConfiguration.MaxCpuCount=2

echo "Report: $report"
