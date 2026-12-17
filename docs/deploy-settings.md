# Deploy and repository settings

The settings that turn on the deploy workflows (`.github/workflows/deploy-production.yml` and
`deploy-dev.yml`), dev's refresh from production (`refresh-dev.yml`), and harden the public
repository (B07 §4, §5 and §9, D466, D469). Nothing in the repository
changes them; until they are set, a merge deploys nothing new.

Follow the parts in order; within a part, the steps are in order too. Each step gives the screen,
the value, why it matters, and how to check it. Secrets and variables are named here, never their
values.

**The switches, in one place** (GitHub → the repository → **Settings** → **Secrets and variables**
→ **Actions** → **Variables** tab):

| Variable | Value | Effect |
|---|---|---|
| `DEPLOY_DEV` | `on` | each merge to main deploys dev's backend |
| `DEPLOY_DEV_WEBSITE` | `on` | after the backend, dev's website, by the `dev` branch (Part 3) |
| `DEV_DEPLOY_HOLD` | any text | holds dev deploys during a campaign; delete it to resume |
| `DEPLOY_PRODUCTION` | `on` | the production workflow may deploy (still only by hand, with approval) |
| `REFRESH_DEV` | `on` | the console's Refresh page on dev may start a refresh from production (Part 5); `DEV_DEPLOY_HOLD` holds it too |

Any other value, or no variable, means off. An off or held run ends green and its summary says so.

---

## Part 1 — The repository (any time)

### 1.1 Secret scanning and push protection

- **Where:** **Settings** → *Security and quality* → **Advanced Security** → **Secret Protection**:
  **Enable**; then **Push protection**: **Enable**.
- **Why:** the repository is public. Scanning finds a committed key; push protection refuses the
  push that would commit one.
- **Check:** the same page shows both as enabled; **Security** → **Secret scanning** lists alerts
  (none, we hope).

### 1.2 Private vulnerability reporting

- **Where:** **Settings** → **Advanced Security** → **Private vulnerability reporting**: **Enable**.
- **Why:** `SECURITY.md` sends reporters there; without it the link has nothing behind it.
- **Check:** **Security** → **Advisories** shows a **Report a vulnerability** button.

### 1.3 Dependabot

- **Where:** **Settings** → **Advanced Security** → **Dependabot alerts**: **Enable**, and
  **Dependabot security updates**: **Enable**.
- **Why:** a known-vulnerable dependency raises an alert and a fix PR. The fix still waits out the
  three-day release age in `pnpm-workspace.yaml`; a PR that can't install yet is expected.
- **Check:** **Security** → **Dependabot** lists alerts or says there are none.

### 1.4 Actions

All on **Settings** → **Actions** → **General**; click **Save** under each section.

1. **Actions permissions:** **Allow tatwater, and select non-tatwater, actions and reusable
   workflows**, with **Allow actions created by GitHub** checked, and under **Allow or block
   specified actions and reusable workflows** the one other action we use: `pnpm/action-setup@*`
   (the workflows pin it by commit).
   *Why:* only GitHub's actions and the pinned pnpm one can run. *Check:* the next CI run is green.
2. **Require actions to be pinned to a full-length commit SHA:** checked.
   *Why:* a tag can be moved to other code; a commit can't. Every workflow already pins
   (`packages/guards` `deployWorkflows.test.ts` holds it). *Check:* the next CI run is green.
3. **Approval for running fork pull request workflows from contributors:** **Require approval for
   all external contributors**.
   *Why:* someone else's pull request runs nothing until you look at it. (A fork's pull request
   never gets the repository's secrets either way, and no workflow it can start names a deploy
   key.) *Check:* the setting reads back after a reload.
4. **Workflow permissions:** **Read repository contents and packages permissions**, and **Allow
   GitHub Actions to create and approve pull requests** unchecked.
   *Why:* a workflow's token can only read unless the workflow asks for more by name; only the
   deploy workflows' website jobs do, to move a branch. *Check:* the next CI run is green.

### 1.5 A ruleset on main

- **Where:** **Settings** → **Rules** → **Rulesets** → **New ruleset** → **New branch ruleset**.
  Name `main`; **Enforcement status** **Active**; **Target branches** → **Add target** → **Include
  default branch**; leave the **Bypass list** empty. Rules:
  - **Restrict deletions**
  - **Require linear history**
  - **Require a pull request before merging** (required approvals 0: a single owner can't approve
    their own pull request, so don't require a code owner's review either)
  - **Require status checks to pass** → **Add checks** → `CI` (from GitHub Actions)
  - **Block force pushes**
- **Why:** main is what dev deploys on every merge and what production deploys from; nothing
  reaches it but a pull request that passed CI.
- **Check:** a direct `git push` to main is refused; a pull request shows `CI` as required.

### 1.6 Greptile

Nothing to set: `greptile.json` limits automatic reviews to pull requests you open, as a cost
control. It is read from the pull request's own branch, so it's not a security boundary.
*Check:* a pull request from anyone else gets no automatic review.

---

## Part 2 — Dev deploys itself (backend)

### 2.1 Dev's deploy key

- **Where:** the Convex dashboard → project `skating-app` → the **dev** deployment
  (`agile-bee-397`) → **Settings** → **Deploy keys** → **Generate a deploy key**. If it offers
  permissions, the narrowest that can deploy.
- **Why:** the workflow deploys with this key alone. It begins `dev:agile-bee-397|`; the workflow
  refuses any other.
- **Check:** copy it straight into step 2.2; don't save it anywhere else.

### 2.2 The `dev` environment

- **Where:** **Settings** → **Environments** → **New environment** → `dev` → **Configure
  environment**.
  - **Deployment branches and tags:** **Selected branches and tags** → **Add deployment branch or
    tag rule** → Ref type **Branch**, pattern `main` → **Add rule**.
  - **Environment secrets** → **Add environment secret**: name `CONVEX_DEPLOY_KEY`, the key from step 2.1.
  - No required reviewers: dev deploys on every merge.
- **Why:** the key lives only in this environment, which only a run on main can enter. The branch
  rule is what keeps a pull request out: a pull request's run is on its own ref, never `main`, so
  even one that edited a workflow to ask for the environment is refused it.
- **Check:** **Environments** lists `dev` with one secret and the branch rule `main`.

### 2.3 Switch dev on

- **Where:** the variables (top of this page): `DEPLOY_DEV` = `on`.
- **Why:** from now on each merge deploys dev's backend. **Announce it as you would a deploy, and
  never while a campaign runs** — set `DEV_DEPLOY_HOLD` first if one is (step 2.4).
- **Check:** **Actions** → **Deploy dev** → **Run workflow** (branch `main`). The run's summary reads
  *Deploying `abc1234` to dev*, then *Backend deployed*; dev's Health shows the new code.

### 2.4 The campaign hold

- **When a corpus or aerial campaign starts:** add the variable `DEV_DEPLOY_HOLD` with any text
  (`campaign` will do; the run's log shows it, and the log is public, so keep it plain).
- **When it ends:** delete `DEV_DEPLOY_HOLD`, then **Actions** → **Deploy dev** → **Run workflow**
  (branch `main`), which deploys main's newest commit.
- **Check:** while held, a merge's **Deploy dev** run is green and its summary reads *Held: nothing
  deployed*.

---

## Part 3 — Dev's website waits for its backend

Vercel builds main by itself on every push, so dev's website can go live before its backend. To
make it wait, Vercel builds dev's website from a `dev` branch that the workflow moves after the
backend deploys. *(Pending the founder's call: this adds a branch to the design D466 describes.
Without Part 3, dev's backend still deploys first, but the website doesn't wait for it.)*

### 3.1 Create the `dev` branch

- **Where:** the variables: `DEPLOY_DEV_WEBSITE` = `on`; then **Actions** → **Deploy dev** → **Run
  workflow**.
- **Check:** the run's last job, **Move the dev branch**, says *Created the `dev` branch*; the
  repository's branches list `dev`.

### 3.2 Vercel builds dev's website from `dev`

Before the cutover, `skating-app-eight.vercel.app` is the project's production address, so:

- **Where:** Vercel → project `skating-app` → **Settings** → **Environments** → **Production** →
  **Branch Tracking**: `dev` → **Save**.
- **Why:** a push to main no longer reaches dev's address; the workflow's move of `dev` does, after
  the backend.
- **Check:** after the next merge, **Deployments** shows a production deployment of branch `dev`
  that started after the **Deploy dev** run's backend job finished.

### 3.3 (Optional) Stop building main

- **Where:** Vercel → **Settings** → **Build and Deployment** → **Ignored Build Step** → **Custom**:
  `[ "$VERCEL_GIT_COMMIT_REF" = "main" ]`.
- **Why:** main's builds no longer serve anything; skipping them halves the builds per merge. Pull
  request previews still build.
- **Check:** the next merge's main deployment shows as canceled; the `dev` one builds.

### 3.4 Fork pull requests need your say

- **Where:** Vercel → **Settings** → **Security** → **Git Fork Protection**: on (the default).
- **Why:** a fork's pull request would otherwise build with the project's build-time secrets.
- **Check:** the setting reads on.

---

## Part 4 — Production (at the cutover)

These are §3.4 and §3.5 of the B07 plan, in its order; nothing here comes before the seed.

### 4.1 The `production` environment (any time before the first deploy)

- **Where:** **Settings** → **Environments** → **New environment** → `production` → **Configure
  environment**.
  - **Required reviewers:** yourself. Leave **Prevent self-review** unchecked: you start the runs
    you approve, and it would stop you.
  - **Allow administrators to bypass configured protection rules:** unchecked.
  - **Deployment branches and tags:** **Selected branches and tags**, rule **Branch** `main`.
  - **Environment secrets:** `CONVEX_DEPLOY_KEY`, a key generated on the **production** deployment
    (`diligent-guanaco-965`) → **Settings** → **Deploy keys**. It begins
    `prod:diligent-guanaco-965|`; the workflow refuses any other.
- **Why:** the production key lives only here; nothing enters without your approval, and nothing
  but a run on main can ask (the branch rule keeps every pull request out, as in step 2.2).
- **Check:** **Environments** lists `production` with a required reviewer, one secret and the rule
  `main`.

### 4.2 Switch production on

- **Where:** the variables: `DEPLOY_PRODUCTION` = `on`.
- **Check:** nothing runs by itself: production deploys only when started (step 4.4).

### 4.3 Vercel serves production from `production`

- **Where:** Vercel → **Settings** → **Domains** → `skating-app-eight.vercel.app` → **Edit** →
  **Connect to an environment**: **Preview**, **Git Branch** `dev` (`main` if Part 3 wasn't done)
  → **Save**. **Then** **Settings** → **Environments** → **Production** → **Branch Tracking**:
  `production` → **Save**.
- **Why:** in that order, dev's address keeps serving dev, and `skate.report` serves only what the
  workflow moved there.
- **Check:** dev's address still loads dev; the next production deployment in **Deployments** is
  of branch `production`.

### 4.4 The first production deploy

- **Where:** **Actions** → **Deploy production** → **Run workflow** → branch `main`, commit empty
  (main's newest), large-index box unchecked → **Run workflow**; then approve the **Deploy the
  backend** job (**Review deployments** → `production` → **Approve and deploy**).
- **Why:** backend first; the website follows only if the backend succeeded.
- **Check:** the summary reads *Backend deployed*, then *Created the `production` branch*; Vercel
  builds it; `skate.report` serves it.

---

## Part 5 — Dev refreshes from production (after the cutover)

Production has to exist first: these come after Part 4, at the runbook's step 5.6
([`deployment-and-release.md`](./deployment-and-release.md)). What a refresh does, and what each
half-way stop leaves, is in that doc's *Refreshing dev from production*.

### 5.1 Production's read key, in dev's environment

- **Where:** the Convex dashboard → the **production** deployment (`diligent-guanaco-965`) →
  **Settings** → **Deploy keys** → a new key with the one permission to read data
  (`deployment:data:view`), nothing that writes. Then GitHub → **Settings** → **Environments** →
  `dev` → **Add environment secret**: name `REFRESH_SOURCE_KEY`.
- **Why:** the refresh reads production with this key alone, in the one step that reads; it begins
  `prod:diligent-guanaco-965|`, and the workflow refuses any other. It lives in the `dev`
  environment beside dev's deploy key, which only a run on main can enter.
- **Check:** `dev` lists two secrets, `CONVEX_DEPLOY_KEY` and `REFRESH_SOURCE_KEY`.

### 5.2 The token the page starts the workflow with

- **Where:** GitHub → your avatar → **Settings** → **Developer settings** → **Fine-grained
  tokens** → **Generate new token**: resource owner you, **Only select repositories** → this one,
  **Repository permissions** → **Actions: Read and write** and nothing else, an expiry within a
  year. Then the Convex dashboard → the **dev** deployment → **Settings** → **Environment
  Variables** → `REFRESH_DISPATCH_TOKEN`.
- **Why:** dev's server asks GitHub to start `refresh-dev.yml` with it, and nothing else reads it;
  it is never sent to a browser. Never set it on production: the preflight fails there while it is
  set.
- **Check:** on dev's console, **Refresh** no longer says it isn't set up. Put the expiry in your
  calendar: when it lapses the page's press is refused with GitHub's words.

### 5.3 Switch refreshes on

- **Where:** the variables: `REFRESH_DEV` = `on`.
- **Why:** until then a press ends green on GitHub and changes nothing; the page says GitHub didn't
  start it.
- **Check:** press **Refresh** on dev (announce it as you would a dev deploy). The page follows the
  run to *Done*, with each table counted before and after; **Actions** → **Refresh dev** shows the
  run, its log counts and table names only.

A refresh and a dev deploy share one lock and never overlap. GitHub keeps one waiting run per lock,
so a third run that queues replaces the one already waiting: a dev deploy cancelled that way is
started again by hand (**Deploy dev** → **Run workflow**); a refresh is pressed again.

---

## When something goes wrong

| What failed | The backend | The website | What to do |
|---|---|---|---|
| The gate refused (off, not main, CI not green, older than production) | unchanged | unchanged | the summary says which; fix it and run again |
| Nobody approved | unchanged | unchanged | approve, or let the run expire |
| The key or link check, something else that could pick the deployment, the deployment that answered, or `convex deploy` | unchanged | unchanged | read the summary and the log; run again once fixed |
| The branch move | **new** | old | **Re-run failed jobs**: the branch moves, the backend isn't repeated |
| Vercel's build | new | old (the last good build serves) | fix and deploy again, or redeploy on Vercel |

A rerun of an older run is refused rather than deploying older code: the backend has no rollback.
Never cancel a run while its backend step is running.
