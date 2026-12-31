# Shared by the standalone WebAssembly decoder and the native app. Keep
# these objects separate. A feature header change affects both builds.
compile_draco_objects() {
  draco_dir=".local/draco-obj/$1"
  draco_compiler=$2
  mkdir -p "$draco_dir"
  draco_objects=""
  draco_jobs=""
  draco_count=0
  for draco_source in cpp/draco/*/*.cc cpp/draco/*/*/*.cc cpp/draco/*/*/*/*.cc; do
    [ -f "$draco_source" ] || continue
    draco_o="$draco_dir/$(echo "$draco_source" | tr '/' '_').o"
    draco_objects="$draco_objects $draco_o"
    if [ -f "$draco_o" ] && [ ! "$draco_source" -nt "$draco_o" ] &&
       [ ! tools/draco-objects.sh -nt "$draco_o" ] &&
       [ -z "$(find cpp/draco -name '*.h' -newer "$draco_o" -print -quit)" ]; then
      continue
    fi
    "$draco_compiler" -c -O3 -std=c++20 -ffp-contract=off -w -Icpp "$draco_source" -o "$draco_o" &
    draco_jobs="$draco_jobs $!"
    draco_count=$((draco_count+1))
    if [ "$draco_count" -ge "${DRACO_JOBS:-6}" ]; then
      wait_draco_jobs
    fi
  done
  wait_draco_jobs
}

wait_draco_jobs() {
  draco_status=0
  for draco_job in $draco_jobs; do wait "$draco_job" || draco_status=$?; done
  draco_jobs=""
  draco_count=0
  return "$draco_status"
}
