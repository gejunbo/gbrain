**The Release workflow no longer fails a push whose head is not the release commit.**

### Fixed
- `release.yml`'s `version` job reports whether the pushed head commits `VERSION` (`head_is_release`), and `ci-gate` is skipped, not failed, for a batched push that carried the release commit plus later commits: those later commits hold their own `changelog.d` fragments under the same VERSION, and no Test or E2E push run names the release commit, so nothing could be published from that push. Release runs 47055662652 and 45996764996 failed this way.
