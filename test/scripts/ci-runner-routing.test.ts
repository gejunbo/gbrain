import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { load as loadYaml } from 'js-yaml';

type Job = {
  'runs-on'?: string;
  strategy?: { matrix: { os?: string[]; target?: string[] } };
};
const root = join(import.meta.dir, '../..');
const load = (name: string) => loadYaml(readFileSync(join(root, '.github/workflows', name), 'utf8')) as { jobs: Record<string, Job> };
// This fork runs the Release gate chain (Test, E2E Tests and the workflows they call) on
// GitHub-hosted runners because its Ubicloud-managed runners are not attached. Everything
// else keeps the Ubicloud labels it was sized for.
const hosted = 'ubuntu-latest';
const hostedArm = 'ubuntu-24.04-arm';
const chain = ['test.yml', 'e2e.yml', 'native-locks.yml', 'persistence-validation.yml', 'stress.yml'];
const ubicloud = {
  small: 'ubicloud-standard-2-ubuntu-2404',
  report: 'ubicloud-standard-4-ubuntu-2404',
  pooled: 'ubicloud-standard-8-ubuntu-2404',
  normal: 'ubicloud-standard-16-ubuntu-2404',
  heavy: 'ubicloud-standard-30-ubuntu-2404',
};
const targetRunners = (job: Job) =>
  JSON.parse(/fromJSON\('([^']+)'\)\[matrix\.target\]/.exec(job['runs-on']!)![1]!) as Record<string, string>;

describe('CI runner routing', () => {
  test('the Release gate chain runs on GitHub-hosted runners and the rest of the owned Linux jobs stay on Ubicloud', () => {
    for (const file of chain) {
      for (const job of Object.values(load(file).jobs)) {
        const runner = job['runs-on'];
        if (!runner || runner.startsWith('${{')) continue;
        expect(runner, file).toMatch(/^ubuntu-latest$|^ubuntu-24\.04-arm$/);
      }
    }
    for (const file of ['heavy-tests.yml', 'convergence-nightly.yml', 'actionlint.yml', 'semgrep.yml', 'harness-check.yml']) {
      for (const job of Object.values(load(file).jobs)) {
        const runner = job['runs-on'];
        if (!runner || runner.startsWith('${{')) continue;
        expect(runner, file).toMatch(/^ubicloud-standard-(2|4|8|16|30)-ubuntu-2404$/);
      }
    }
    const release = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');
    expect(release).not.toContain('ubicloud');
    expect(load('osv-scanner.yml').jobs['osv-scan']['runs-on']).toBeUndefined();
  });

  test('every lane of the gate chain names the GitHub-hosted runner its size maps to', () => {
    for (const name of ['slow-brainbench-e2e', 'brainbench', 'slow-entity-resolve-perf', 'admin-browser', 'shared-skills-compatibility']) {
      expect(load('test.yml').jobs[name]['runs-on'], name).toBe(hosted);
    }
    expect(load('test.yml').jobs.verify['runs-on']).toBe(hosted);
    for (const name of ['jsonb-parity', 'tier2', 'tier1-backend-matrix', 'coverage-full-unit', 'coverage-full-slow', 'coverage-full-e2e', 'tier1']) {
      expect(load('e2e.yml').jobs[name]['runs-on'], name).toBe(hosted);
    }
    expect(load('e2e.yml').jobs['coverage-full-serial']['runs-on']).toBe(hosted);
    expect(load('e2e.yml').jobs['tier1-graduation']['runs-on']).toBe(hosted);
    expect(load('persistence-validation.yml').jobs['read-performance']['runs-on']).toBe(hosted);
    expect(load('persistence-validation.yml').jobs.invariants['runs-on']).toBe(hosted);
    expect(load('persistence-validation.yml').jobs.reconciliation['runs-on']).toBe(hosted);
    expect(load('persistence-validation.yml').jobs.convergence['runs-on']).toBe(hosted);
    expect(load('persistence-validation.yml').jobs['deployment-matrix']['runs-on']).toBe(hosted);
    // Outside the chain, sizing is unchanged.
    expect(load('convergence-nightly.yml').jobs.convergence['runs-on']).toBe(ubicloud.report);
    expect(load('heavy-tests.yml').jobs.heavy['runs-on']).toBe(ubicloud.heavy);
  });

  test('unit shards, the serial pool and the selected E2E lane keep their separate labels on GitHub-hosted runners', () => {
    expect(load('test.yml').jobs.test['runs-on']).toBe(hosted);
    expect(load('e2e.yml').jobs['selected-e2e']['runs-on']).toBe(hosted);
    expect(load('test.yml').jobs['serial-tests']['runs-on']).toBe(hosted);
  });

  test('security matrix labels and native platform coverage retain their identities', () => {
    const security = load('test.yml').jobs['security-regressions'];
    expect(security.strategy!.matrix.os).toEqual(['ubuntu-latest', 'macos-26', 'windows-latest']);
    for (const os of security.strategy!.matrix.os!) {
      const expression = security['runs-on']!.replace(/^\$\{\{\s*|\s*\}\}$/g, '');
      expect(runInNewContext(expression, { matrix: { os } }, { timeout: 100 })).toBe(os);
    }
    const native = load('native-locks.yml');
    expect(targetRunners(native.jobs.native)).toEqual({
      'linux-x64-glibc': hosted,
      'linux-arm64-glibc': hostedArm,
      'darwin-arm64': 'macos-26',
      'darwin-x64': 'macos-26-intel',
      'win32-x64': 'windows-2022',
      'win32-arm64': 'windows-11-arm',
    });
    expect(native.jobs.native.strategy!.matrix.target).toEqual(Object.keys(targetRunners(native.jobs.native)));
    expect(targetRunners(native.jobs.musl)).toEqual({ 'linux-x64-musl': hosted, 'linux-arm64-musl': hostedArm });
    expect(native.jobs.musl.strategy!.matrix.target).toEqual(['linux-x64-musl', 'linux-arm64-musl']);
  });

  test('macOS 26 validation is pinned, time-boxed, label-gated on pull requests and uses no secrets', () => {
    const text = readFileSync(join(root, '.github/workflows/macos-validation.yml'), 'utf8');
    const workflow = loadYaml(text) as { on: Record<string, unknown>; jobs: Record<string, Job & { 'timeout-minutes'?: number; if?: string }> };
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'schedule', 'workflow_dispatch']);
    const job = workflow.jobs['macos-26']!;
    expect(job['runs-on']).toBe('macos-26');
    expect(job['timeout-minutes']).toBeGreaterThan(0);
    expect(job.if).toContain("contains(github.event.pull_request.labels.*.name, 'macos-validation')");
    expect(text).not.toMatch(/\$\{\{[^}]*secrets\./);
  });

  test('status and planning jobs are hosted, while the Ubicloud-only workflows keep their labels', () => {
    for (const name of ['changes', 'gitleaks', 'dependency-audit', 'test-status', 'native-only-status']) {
      expect(load('test.yml').jobs[name]['runs-on'], name).toBe(hosted);
    }
    for (const name of ['prepare-e2e', 'e2e-status']) expect(load('e2e.yml').jobs[name]['runs-on'], name).toBe(hosted);
    expect(load('test.yml').jobs['coverage-report']['runs-on']).toBe(hosted);
    expect(load('e2e.yml').jobs['coverage-full-report']['runs-on']).toBe(hosted);
    expect(load('actionlint.yml').jobs.actionlint['runs-on']).toBe(ubicloud.small);
    expect(load('semgrep.yml').jobs.semgrep['runs-on']).toBe(ubicloud.report);
  });

  test('actionlint recognizes every custom label still in use and watches its configuration', () => {
    const config = loadYaml(readFileSync(join(root, '.github/actionlint.yaml'), 'utf8')) as { 'self-hosted-runner': { labels: string[] } };
    expect(config['self-hosted-runner'].labels.sort()).toEqual([ubicloud.small, ubicloud.report, ubicloud.pooled, ubicloud.normal, ubicloud.heavy, 'ubicloud-standard-4-arm-ubuntu-2404'].sort());
    const workflow = loadYaml(readFileSync(join(root, '.github/workflows/actionlint.yml'), 'utf8')) as { on: Record<string, { paths: string[] }> };
    for (const event of ['push', 'pull_request']) expect(workflow.on[event].paths).toContain('.github/actionlint.yaml');
  });
});
