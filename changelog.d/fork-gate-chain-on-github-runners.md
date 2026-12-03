**The Release gate chain runs on GitHub-hosted runners in this fork.**

### Changed
- Test, E2E Tests and the workflows they call (`native-locks`, `persistence-validation`, `stress`) no longer name Ubicloud labels: Linux lanes run on `ubuntu-latest` and ARM64 cells on `ubuntu-24.04-arm`, so the release gate can get runs on a fork whose Ubicloud-managed runners are not attached. The rest of the owned Linux jobs keep their Ubicloud labels and sizes.
- `test/scripts/ci-runner-routing.test.ts` and the runner assertions in `data-safety-native-workflow.test.ts` and `run-verify-parallel.test.ts` were rewritten for the split; `docs/TESTING.md` names which workloads are in the chain.
- Lanes sized for 8 and 16 vCPUs (`verify`, E2E Tier 1, coverage) now share 4 vCPUs, so expect longer wall times; Tier 1's CLI `init` timeouts are the first thing to raise if it exceeds them.
