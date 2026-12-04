#!/usr/bin/env bash
# Usage: run.sh <ablation-root> <run-id> <condition>
# Starts one isolated Codex run from a fresh copy of template-<condition>.
set -euo pipefail
root=$1 id=$2 condition=$3
here=$(cd "$(dirname "$0")" && pwd)
run=$root/runs/$id
mkdir -p "$run/home" "$run/codex"
cp -cR "$root/template-$condition" "$run/repo"
cp "$HOME/.codex/auth.json" "$run/codex/"
cat > "$run/codex/config.toml" <<EOF
model = "gpt-6.2-sol"
model_reasoning_effort = "medium"
approval_policy = "never"
[features]
plugins = false
apps = false
memories = false
[skills.bundled]
enabled = false
[sandbox_workspace_write]
writable_roots = ["$run/repo/.git"]
network_access = false
[projects."$run/repo"]
trust_level = "trusted"
EOF
cd "$run/repo"
start=$(date +%s)
set +e
env HOME="$run/home" CODEX_HOME="$run/codex" GIT_CONFIG_GLOBAL=/dev/null \
  GIT_AUTHOR_NAME=dev GIT_AUTHOR_EMAIL=dev@example.com GIT_COMMITTER_NAME=dev GIT_COMMITTER_EMAIL=dev@example.com \
  timeout 4500 codex exec --json -s workspace-write --skip-git-repo-check -C "$run/repo" "$(cat "$here/task-prompt.md")" \
  > "$run/transcript.jsonl" 2> "$run/stderr.txt"
echo "exit=$? seconds=$(( $(date +%s) - start ))" > "$run/status.txt"
