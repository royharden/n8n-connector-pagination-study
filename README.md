# n8n connector pagination study

This study exercises the pagination helper, legacy HTTP client, and workflow expression engine from a pinned n8n checkout. The HTTP responses are mocked with nock and use synthetic item IDs and a documentation-range address.

The cases check next-link and page-parameter pagination, query merging, early termination, and how the helper handles HTTP 500, 429, a terminal 404, and a malformed next link. A separate canary verifies that the operating system denies a raw TCP connection. [Pinned n8n checkout](https://github.com/n8n-io/n8n/commit/de61319fed192ef0b9b76b54e97ccf605f528fde)

## Run the study offline

Prepare a Linux test environment with Node.js 24 and the versions of nock and tsx listed in `package.json`. Obtain n8n separately and verify that `git rev-parse HEAD` in that checkout returns `de61319fed192ef0b9b76b54e97ccf605f528fde`. The harness needs dependencies resolved for that checkout's workflow and backend-network packages, and the workflow package built at `packages/workflow/dist/esm/index.js`. The pinned checkout uses pnpm 12.4.2. [Upstream manifest](https://github.com/n8n-io/n8n/blob/de61319fed192ef0b9b76b54e97ccf605f528fde/package.json)

Set `N8N_UPSTREAM` to the absolute path of the prepared checkout. Set `N8N_DIAGNOSTICS_ENABLED=false` and `DO_NOT_TRACK=1`, and clear proxy environment variables. From the study directory, run `npm test` inside a process-tree guard that denies TCP connections with `EACCES` or `EPERM`. Start the guard before invoking the test. The raw TCP canary requires that denial and fails if a connection can be made. The test command uses preinstalled dependencies.

The upstream checkout is a separate dependency governed by n8n's pinned license. This repository grants no additional reuse license for the original study files. [n8n license at the pin](https://github.com/n8n-io/n8n/blob/de61319fed192ef0b9b76b54e97ccf605f528fde/LICENSE.md)
