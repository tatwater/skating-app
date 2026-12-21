# Deploy and repository settings

The settings that turn on the deploy workflows (`.github/workflows/deploy-production.yml` and
`deploy-dev.yml`), dev's refresh from production (`refresh-dev.yml`), and harden the public
repository (B07 §4, §5 and §9, D466, D469). Nothing in the repository
changes them; until they are set, a merge deploys nothing new.

Follow the parts in order; within a part, the steps are in order too. Each step gives the screen,
the value, why it matters, and how to check it. Secrets and variables are named here, never their
values.

**The switches, in one place** (GitHub → the repository → **Settings** → **Secrets and variables**
→ **Actions** → **Variables** tab → **Repository variables**). The tab shows two lists,
*Environment variables* and *Repository variables*; these are all **repository** variables. The
job that reads them runs outside any environment, so one made as an environment variable is never
seen, and its switch reads as off.

This table is a reference, not a list to make now: a variable that doesn't exist is off, and each
is added at its own step.

| Variable | Value | Effect | Added |
|---|---|---|---|
| `DEPLOY_DEV` | `on` | each merge to main deploys dev's backend | step 2.3 |
| `DEPLOY_DEV_WEBSITE` | `on` | after the backend, dev's website, by the `dev` branch (Part 3) | step 3.1 |
| `DEV_DEPLOY_HOLD` | any text | holds dev deploys and dev's refresh during a campaign on dev, and through the cutover; delete it to resume | only while a campaign on dev or the cutover runs (step 2.4), then deleted |
| `DEPLOY_PRODUCTION` | `on` | the production workflow may deploy (still only by hand, with approval) | at the cutover, step 4.2 |
| `PRODUCTION_DEPLOY_HOLD` | any text | holds production deploys during a campaign against production (after the cutover, campaigns run there); delete it to resume | only while a campaign against production runs (step 2.4), then deleted |
| `REFRESH_DEV` | `on` | the console's Refresh page on dev may start a refresh from production (Part 5); `DEV_DEPLOY_HOLD` holds it too | step 5.4 |

For a switch, any other value, or no variable, means off. A hold is the other way round: it holds
on **any** text, so a hold made early with a placeholder in it stops every deploy it covers. An off
or held run ends green and its summary says so.
Every variable here is a switch or a hold, and nothing else goes in as one: GitHub prints a
step's variables in its log, which is public, and masks only secrets. So the staff list is a
secret of the `convex-dev` environment, not a variable: `REFRESH_STAFF_IDS` (step 5.3, optional).

**The two GitHub environments are `convex-dev` and `convex-production`.** Not `dev` or
`production`: the repository already has Vercel's **Production** and **Preview** environments, and
GitHub's environment names ignore case, so ours are named apart.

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
- **Check:** **Security** → **Advisories**. As the repository's owner you see **New draft security
  advisory** there, not the reporter's button. The **Report a vulnerability** button shows to
  someone who isn't a maintainer: open the same page in a private window, signed in as another
  account.

### 1.3 Dependabot

- **Where:** **Settings** → **Advanced Security** → **Dependabot alerts**: **Enable**, and
  **Dependabot security updates**: **Enable**.
- **Why:** a known-vulnerable dependency raises an alert and a fix PR. The fix still waits out the
  three-day release age in `pnpm-workspace.yaml`; a PR that can't install yet is expected.
- **Then the token it installs with:** **Settings** → **Secrets and variables** →
  **Dependabot** → **New repository secret**: name `FONTAWESOME_NPM_AUTH_TOKEN`, the same token
  as the Actions secret of that name. Dependabot itself reads it through `.github/dependabot.yml`,
  which gives it FontAwesome's registry (the `@fortawesome` scope `.npmrc` sends there) with this
  secret as its token; without that file the secret is never used, and every **Dependabot Updates**
  run fails with *authentication required* from `npm.fontawesome.com` (ten did after the merge of
  2026-12-19). The same file turns off scheduled version-update pull requests
  (`open-pull-requests-limit: 0`): only security updates open. A Dependabot pull request's CI gets
  Dependabot's secrets too, never Actions', so the copy serves its install as well.
- **Check:** **Security** → **Dependabot** lists alerts or says there are none. The secret is on
  another page: **Settings** → **Secrets and variables** → **Dependabot** lists
  `FONTAWESOME_NPM_AUTH_TOKEN`. Once `.github/dependabot.yml` is on main, the next **Dependabot
  Updates** run (in **Actions**) gets past FontAwesome's registry, and the next Dependabot pull request's CI gets past the install.
  **Not confirmed until then:** that Dependabot authenticates to `npm.fontawesome.com` with the
  token as configured, and that it reads pnpm's workspace from the root.

### 1.4 Actions

All on **Settings** → **Actions** → **General**; click **Save** under each section. Where a check
says the next CI run is green, you needn't wait for one: **Actions** → **CI** → **Run workflow**
(branch `main`) starts one now (the workflow takes `workflow_dispatch`).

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
  reaches it but a pull request that passed CI. It ends direct pushes to main, yours included: a
  change to a doc is a pull request too.
- **Check:** a direct `git push` to main is refused; a pull request shows `CI` as required.

### 1.6 A ruleset on the deploy branches

- **Where:** **Settings** → **Rules** → **Rulesets** → **New ruleset** → **New branch ruleset**.
  Name `deploy-branches`; **Enforcement status** **Active**; **Target branches** → **Add target** →
  **Include by pattern**: `dev`, then again for `production` (a ruleset may name a branch that
  doesn't exist yet, so it can be made before either); leave the **Bypass list** empty. Rules:
  - **Restrict deletions**
  - **Block force pushes**
- **Why:** the workflows only ever move these branches forward, so neither rule touches them; a
  deletion, or a move backward by hand, is refused. **What it doesn't stop:** a forward push to
  either branch by anyone with write access, which Vercel would build (for `production`, for the
  public address) with no approval. Only the people who can write to the repository keep that
  closed.
- **Check:** the ruleset lists both branches and both rules; once `dev` exists, `git push --force`
  to it, or deleting it, is refused.

### 1.7 Greptile, and the `docs` label

`greptile.json` limits automatic reviews to pull requests you open, as a cost control, and skips a
pull request labeled `docs` (its `disabledLabels`): the docs lane (`plans/README.md`, *The docs
lane*). It is read from the pull request's own branch, so it's not a security boundary; CI fails a
pull request labeled `docs` that changes anything but Markdown, which keeps the label honest.

- **Where:** nothing to do. The `docs` label exists: made on 2026-12-18 by renaming GitHub's
  default `documentation` label, so the repository has one label for documentation, not two. You
  put it on a docs pull request; adding or removing a label on a pull request runs its CI again, a
  closed or merged one included, so label a merged pull request only if you mean to (the rename came
  just after `documentation` was added to the merged #287, which did exactly that).
- *Not a step, only if the repository were ever rebuilt:* `gh label create docs --repo
  tatwater/skating-app --description "Markdown only: no Greptile review, guards-only CI"` makes it
  again.
- **Check:** `gh label list --repo tatwater/skating-app` shows `docs` and no `documentation`; a
  pull request from anyone else gets no automatic review, and the first docs pull request gets
  none either (the lane's own test, in `plans/README.md`).
- **(Optional) Allow auto-merge:** **Settings** → **General** → *Pull Requests* → **Allow
  auto-merge**: checked. It does something only once step 1.5's ruleset requires `CI`; then
  `gh pr merge --auto --squash` right after `gh pr ready` merges a docs pull request once its
  guards have passed (the draft's own run counts).

---

## Part 2 — Dev deploys itself (backend)

### 2.1 Dev's deploy key

- **Where:** the Convex dashboard → project `skating-app` → the **dev** deployment
  (`agile-bee-397`) → **Settings** → **Deploy keys** → **Generate a deploy key**. The *Create Deploy
  Key* panel asks for a name, an expiration and its permissions (about 25 boxes, all ticked to
  begin with):
  - **Name:** `github-actions-deploy-dev`.
  - **Expiration:** **No expiration**. A key that expires breaks deploys on a date nobody
    remembers; this one lives only in the GitHub environment (step 2.2), and is deleted from this
    same page if it ever needs to go.
  - **Permissions:** **Select none**, then tick only `deployment:deploy`.
- **Why:** the workflow deploys with this key alone, and deploying is all it needs: the first real
  **Deploy dev** run, on 2026-12-19, deployed with a key that held `deployment:deploy` and nothing
  else. It begins `dev:agile-bee-397|`; the workflow refuses any other. (Dev's refresh, after the
  cutover, needs this key wider: step 5.1.)
- **Check:** copy it straight into step 2.2; don't save it anywhere else.

### 2.2 The `convex-dev` environment

- **First, look:** on GitHub, the repository → **Settings** → **Environments** (not Vercel's page of
  the same name: both products use the word). A run whose job names an environment might
  create it, unprotected. On 2026-12-18 two **Deploy dev** runs whose backend job was skipped
  created no `convex-dev` environment; a job that runs may still. If `convex-dev` is already listed,
  open it and configure it as below instead of making a new one.
- **Where:** GitHub → the repository → **Settings** → **Environments** → **New environment** →
  `convex-dev` → **Configure environment**.
  - **Deployment branches and tags:** **Selected branches and tags** → **Add deployment branch or
    tag rule** → Ref type **Branch**, pattern `main` → **Add rule**.
  - **Environment secrets** → **Add environment secret**: name `CONVEX_DEPLOY_KEY`, the key from step 2.1.
  - No required reviewers: dev deploys on every merge.
- **Why:** the key lives only in this environment, which only a run on main can enter. The branch
  rule is what keeps a pull request out: a pull request's run is on its own ref, never `main`, so
  even one that edited a workflow to ask for the environment is refused it.
- **Check:** GitHub's **Environments** lists `convex-dev` with one secret and the branch rule
  `main`.

### 2.3 Switch dev on

- **Where:** the variables (top of this page): `DEPLOY_DEV` = `on`.
- **Why:** from now on each merge deploys dev's backend. **Announce it as you would a deploy, and
  never while a campaign runs** — set `DEV_DEPLOY_HOLD` first if one is (step 2.4).
- **Check:** **Actions** → **Deploy dev** → **Run workflow** (branch `main`). The run's summary reads
  *Deploying `abc1234` to dev*, then *Backend deployed*; dev's Health shows the new code. Seen on
  2026-12-19: the summary read *Deploying `a6d360d` to dev*, then *Backend deployed*; the key showed
  masked in the public log; dev then answered with that commit. The first run a merge started, the
  same day (`870997b`), measured against the commit dev had recorded (*dev's backend runs
  `a6d360d`; `870997b` is newer*) and deployed; main's **CI** for that push was skipped as already
  tested.

### 2.4 The holds

- **When a corpus or aerial campaign starts on dev, or the cutover does** (the runbook's step 2.1):
  add the variable `DEV_DEPLOY_HOLD` with any text (`campaign` will do; the run's log shows it, and
  the log is public, so keep it plain). It holds dev's deploys and its refresh from then on; a
  deploy run already waiting or under way is stopped by hand (*Set while a run waits or runs*,
  below).
- **When it ends:** delete `DEV_DEPLOY_HOLD`, then **Actions** → **Deploy dev** → **Run workflow**
  (branch `main`), which deploys main's newest commit.
- **After the cutover, campaigns run against production:** `PRODUCTION_DEPLOY_HOLD` holds the
  production workflow the same way, for the campaign's length. Delete it when the campaign ends,
  and start **Deploy production** again if a deploy waited.
- **Set while a run waits or runs:** setting a hold doesn't stop a run already under way, so stop
  it yourself. In **Actions**, a **Deploy production** run waiting for your approval: open it →
  **Review deployments** → **Reject**. A **Deploy dev** or **Deploy production** run that is queued,
  or still in its gate: **Cancel workflow**. One whose backend step has started is never canceled
  (the last rule on this page): let it finish, and hold the campaign's first load until it has.
  GitHub's documentation doesn't say whether a variable changed while a run waits reaches that
  run's later jobs, so stopping it by hand is what's relied on. The backend step does read the hold
  again just before it pushes, and when it sees the hold it refuses, red, with the website unmoved;
  treat that as a second line, not the first. Delete the hold when the campaign ends and start a
  new run.
- **Check:** while held, a merge's **Deploy dev** run is green and its summary reads *Held: nothing
  deployed*; so does a **Deploy production** run while its hold is set.

---

## Part 3 — Dev's website waits for its backend

Vercel builds main by itself on every push, so dev's website can go live before its backend. To
make it wait, Vercel builds dev's website from a `dev` branch that the workflow moves after the
backend deploys. *(Approved by the founder, 2026-12-17: the branch D466's amendment describes.
Without Part 3, dev's backend still deploys first, but the website doesn't wait for it.)*

### 3.1 Create the `dev` branch behind the workflows, and let the first run move it

The branch starts behind the commits that brought the deploy workflows, so the first run has to
move it past changes to `.github/workflows`. **Confirmed on 2026-12-19 that GitHub allows it:** the
run's third job moved `dev` from `62580ed` to `a6d360d`, past the commits that added and changed the
workflows, with the run's own token. No other token is needed.

- **Where:** a terminal in a checkout of this repository, signed in to `gh` as you. Make the
  branch at the commit just **before** the one that brought the deploy workflows to main, so the
  first run has to move it past them:
  ```sh
  git fetch origin main
  LANDED=$(git log --format=%H --diff-filter=A origin/main -- .github/workflows/deploy-dev.yml)
  gh api --method POST repos/tatwater/skating-app/git/refs -f ref=refs/heads/dev -f sha="$(git rev-parse "$LANDED^")"
  ```
  Then the variables: `DEPLOY_DEV_WEBSITE` = `on`; then **Actions** → **Deploy dev** → **Run
  workflow**.
- **Check:** **Actions** lists the run as **Deploy dev**: that is the run's name, and **Move the dev
  branch** is its third job, not a run of its own. Open the run: the jobs are listed on the left,
  and the summary page shows the move under **Website**, *Moved the `dev` branch from …* to main's
  newest commit. The repository's branches show `dev` there.
- **If a move is ever refused** (*Website not moved*, *GitHub answered 403* or *422*): the backend
  is deployed and the summary gives the command that moves the branch by hand; run it (`gh` may need
  the `workflow` scope for a move past a workflow change: `gh auth refresh -s workflow`). Any other
  answer (a 5xx, say) is GitHub's own failure; use **Re-run failed jobs**. Should GitHub ever refuse
  the run's own token for good, the fallback would be a fine-grained token (**Contents** and
  **Workflows**, read and write, this repository only) for the website jobs alone; it isn't expected
  to be needed.

### 3.2 Vercel builds dev's website from `dev`

Before the cutover, `skating-app-eight.vercel.app` is the project's production address, so:

- **Where:** Vercel → project `skating-app` → **Settings** → **Environments** → **Production** →
  **Branch Tracking**: `dev` → **Save**.
- **Why:** a push to main no longer reaches dev's address; the workflow's move of `dev` does, after
  the backend.
- **Check:** after the next merge, **Deployments** shows a production deployment of branch `dev`
  that started after the **Deploy dev** run's backend job finished. Look for one thing while
  there: whether Vercel builds a commit again for `dev` that it already built for main, or reuses
  that build. Either serves dev; a reused build means the deployment's time is main's, not the
  move's. **Seen on the first merge with the setting on** (2026-12-19, merge commit `870997b`): the
  backend job finished at 06:05:44 UTC and the `dev` branch moved at 06:05:56; GitHub's deployment
  records show one Vercel deployment of that commit, in Vercel's **Production** environment, ready
  at 06:06:54, and none recorded for main's push. So the website went live after its backend.
  Whether Vercel reused a build is still not known from those records (not confirmed).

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

### 3.5 Vercel Authentication off, and dev's sign-up Restricted

Before step 4.4, whether or not the rest of Part 3 was done. *(The founder's ruling, 2026-12-18;
dev's sign-up mode, 2026-12-19.)* **Done on 2026-12-19**, both halves.

- **Where:** Vercel → **Settings** → **Deployment Protection** → **Vercel Authentication**:
  **Disabled** → **Save**. Then dev's sign-up mode: the Clerk dashboard → the application → the
  instance switcher reads **Development** → **Configure** → **Restrictions** → **Sign-up mode**:
  **Restricted** → **Save**. Existing accounts keep signing in; a new one needs an invitation from
  the dashboard, or a user made there. *(The founder's ruling, 2026-12-19: Restricted, not an
  allowlist. On that day dev was found in **Public** mode with the allowlist off, though this step
  had said it was restricted to an allowlist.)*
- **Why:** Preview deployments of the project send a visitor to Vercel's own sign-in first (seen
  2026-12-18), and at step 4.4 dev's address moves to the Preview environment, where that protection
  would put dev behind a Vercel sign-in as well as its own. The app has its own sign-in, and nobody
  can sign up on dev by themselves, so the second sign-in protects nothing. **What it opens:** a
  pull request's preview address is then open to anyone holding the link, and shows what dev's own
  address shows today: the public pages, and a sign-in that only dev's existing accounts get past
  (each preview talks to dev). Turning off Vercel's comment on the pull request wouldn't hide it,
  since GitHub's public deployment records for the repository carry each preview's address. Every
  response there carries `noindex` (as on every deployment that isn't production:
  `apps/web/src/lib/securityHeaders.ts`), and Git Fork Protection (step 3.4) stays on.
- **Not confirmed:** whether Vercel would in fact have protected a domain assigned to a Preview
  branch, as it does a preview's own address. Off, it doesn't matter.
- **Check:** a pull request's preview address loads the app without a Vercel sign-in; on dev, a new
  address can't sign up. Seen on 2026-12-19: a pull request's preview address answered `200` with
  `x-robots-tag: noindex, nofollow` and no Vercel sign-in; dev's **Sign-up mode** reads
  **Restricted**.

---

## Part 4 — Production (at the cutover)

These are §3.4 and §3.5 of the B07 plan, in its order; nothing here comes before the seed.

### 4.1 The `convex-production` environment (any time before the first deploy)

- **First, look**, as in step 2.2, on GitHub (the repository → **Settings** → **Environments**):
  if `convex-production` is already listed, configure that one.
  Skipped **Deploy dev** jobs made no environment (step 2.2), but the production workflow has never
  run, so whether its skipped jobs would is not confirmed.
- **Where:** on GitHub, the repository → **Settings** → **Environments** → **New environment** →
  `convex-production` → **Configure environment**. Vercel's **Settings** → **Environments** page,
  of the same name, is not the one (it holds Vercel's Production and Preview).
  - **Required reviewers:** yourself. Leave **Prevent self-review** unchecked: you start the runs
    you approve, and it would stop you.
  - **Allow administrators to bypass configured protection rules:** unchecked.
  - **Deployment branches and tags:** **Selected branches and tags**, rule **Branch** `main`.
  - **Environment secrets:** `CONVEX_DEPLOY_KEY`, a key generated on the **production** deployment
    (`diligent-guanaco-965`) → **Settings** → **Deploy keys**, as dev's was (step 2.1): name
    `github-actions-deploy-production`, **No expiration**, **Select none** and then only
    `deployment:deploy`. It begins `prod:diligent-guanaco-965|`; the workflow refuses any other.
- **Why:** the production key lives only here; nothing enters without your approval, and nothing
  but a run on main can ask (the branch rule keeps every pull request out, as in step 2.2).
- **Check:** GitHub's **Environments** lists `convex-production` with a required reviewer, one
  secret and the rule `main`.

### 4.2 Switch production on

- **Where:** the variables: `DEPLOY_PRODUCTION` = `on`. `PRODUCTION_DEPLOY_HOLD` stays unset
  until a campaign runs against production (step 2.4).
- **Check:** nothing runs by itself: production deploys only when started (step 4.3).

### 4.3 The first production deploy

- **Where:** **Actions** → **Deploy production** → **Run workflow** → branch `main`, commit empty
  (main's newest), and **Accept index changes on large tables** ticked → **Run workflow**; then
  approve the **Deploy the backend** job (**Review deployments** → `convex-production` → **Approve
  and deploy**).
- **Why:** backend first; the website follows only if the backend succeeded. The box: production
  holds the seed, and its first deploy builds every index on it, so Convex stops a push that adds an
  index to a large table unless told to wait while it backfills. On 2026-12-21, run with the box
  unticked, Convex stopped the push at the indexes on the weather archive (about 135,000 rows). It
  comes before Vercel's change (step 4.4) because Vercel refused to track a `production` branch that
  didn't exist yet (2026-12-21), and this run is what creates it.
- **If it fails:** Convex applies a push only once it completes, so a failed first run changed
  nothing on production. Start again as a new run (**Run workflow**), not **Re-run failed jobs**.
- **Check:** the summary reads *Backend deployed*, then *Created the `production` branch*. Nothing
  serves that branch yet: Vercel's production branch is still the old one until step 4.4. If the
  branch's creation is refused, the summary gives the command that creates it by hand (step 3.1's
  case).

### 4.4 Vercel serves production from `production`

- **First:** step 3.5 is done (Vercel Authentication off), or dev's address would sit behind a
  Vercel sign-in once it serves from Preview; and step 4.3 has created the `production` branch.
- **Where**, in this order:
  1. Vercel → **Settings** → **Environments** → **Production** → **Branch Tracking**:
     `production` → **Save**.
  2. **Settings** → **Domains** → `skating-app-eight.vercel.app` → **Edit** → **Connect to an
     environment**: **Preview**, **Git Branch** `dev` (`main` if Part 3 wasn't done) → **Save**.
     **Right after**, build that branch for Preview: **Deployments** → **Create Deployment** → the
     `dev` branch (or `main`) → **Create**. It builds with Preview's variables.
  3. The site's two addresses, the other way round from before (`skate.report` redirected to
     `www.skate.report`, which served). On **Settings** → **Domains**, the apex first:
     `skate.report` → **Edit** → **Connect to an environment**: **Production** → **Save**; then
     `www.skate.report` → **Edit** → **Redirect to Another Domain**: `skate.report`, **308
     Permanent Redirect** → **Save**. The apex is the site's address (*the founder's ruling,
     2026-12-18*): no redirect hop on the address people say and share, one origin for the phone
     app's links later, and drafts, sign-in and web push are bound to the origin, so it is hard to
     change after launch. Production's `WEB_APP_URL` is `https://skate.report` to match (the
     runbook's step 1.4).
  4. Production's variables (the runbook's step 4.4 lists them).
  5. **Deployments** → **Create Deployment** → the `production` branch → **Create**: it builds for
     Production with Production's variables. Changing the tracked branch builds nothing by itself.
- **Why:** dev's deploys are held from the runbook's step 2.1 to 5.7, so the `dev` branch doesn't
  move and no Preview build of it exists until one is made by hand; the runbook's step 4.5 check and
  the runbook's step 5.7 **Refresh** press both need dev's console. The `dev` branch is where the
  last **Deploy dev** run left it: the commit dev's held backend runs, or an older one, never a
  newer one (the workflow moves it only after the backend deploys). If it is `main` instead (Part 3
  not done), check that no merge has landed since step 2.1, or the build is newer than dev's
  backend. In this order `skate.report` serves only what the workflow moved there.
- **Not confirmed:** what dev's address serves in the moment it is reassigned, before that build
  finishes.
- **Check:** the builds finish; dev's address loads dev, and its network tab shows Convex
  `agile-bee-397` and dev's Clerk instance. The production deployment in **Deployments** is of
  branch `production`. For the two addresses, from a terminal: `curl -sI
  https://www.skate.report` answers `308` with `location: https://skate.report/`, and `curl -sI
  https://skate.report` answers `200`.

---

## Part 5 — Dev refreshes from production (after the cutover)

Production has to exist first: these come after Part 4, at the runbook's step 5.7
([`deployment-and-release.md`](./deployment-and-release.md)), with Part 2 done (`DEPLOY_DEV` on).
What a refresh does, and what each half-way stop leaves, is in that doc's *Refreshing dev from
production*.

### 5.1 The refresh's keys, in dev's environment

**First, dev's deploy key, wider.** The refresh workflow writes dev with the same secret the deploy
workflow deploys with (`CONVEX_DEPLOY_KEY` in `convex-dev`), and step 2.1's key can only deploy.

- **Where:** the Convex dashboard → the **dev** deployment (`agile-bee-397`) → **Settings** →
  **Deploy keys** → **Generate a deploy key**: name `github-actions-deploy-refresh-dev`, **No
  expiration**, **Select none**, then tick these, and nothing else:
  - `deployment:deploy`: the deploy workflow shares the secret;
  - `deployment:data:view`: counting dev's tables, before and after (the CLI's system queries,
    `scripts/deployment-data/src/source.ts`);
  - `deployment:backups:view`: asking whether an import is running (`_system/cli/queryImport:list`
    needs it);
  - `deployment:data:write` and `deployment:backups:import`: the import (`convex import --replace`),
    whose snapshot import needs the second;
  - `deployment:functions:runInternalQueries`, `deployment:functions:runInternalMutations` and
    `deployment:functions:runInternalActions`: the run's record on dev (`devRefresh`), the Inbox
    seed's clear and filing, and the rebuilds (`backfill-cells` and the library, summary and task
    passes);
  - `deployment:functions:actAsUser`: the Inbox seed files its moderator acts as the person who
    pressed **Refresh** (`convex run --identity`).

  Nine in all. Then GitHub → **Settings** → **Environments** → `convex-dev` → `CONVEX_DEPLOY_KEY`
  → **Update**, with the new key. Then delete step 2.1's key (`github-actions-deploy-dev`) on the
  same Convex page.
- **The two backups permissions**, found on 2026-12-21 when the first refresh stopped without
  them: the imports check reads `_system/cli/queryImport:list`, which needs ViewBackups, and the
  snapshot import needs ImportBackups (Convex's own source, `get-convex/convex-backend`:
  `npm-packages/system-udfs/convex/_system/cli/queryImport.ts` and
  `crates/local_backend/src/snapshot_import.rs`, read 2026-12-21). Counting tables and rows, and
  reading production through data sync export, need only `deployment:data:view`. How the miss
  showed: a system query refused for a missing permission answers HTTP 200 with an error status, so
  the refresh first said *the deployment answered without its list of imports*; it now says the
  permission is the likely cause.
- **A key's permissions can't be changed after it's made.** A wider key is a new key, put in the
  secret the same way, and the old one deleted.
- **Why:** every step that writes dev holds this key alone; the wider key reaches dev only, and
  still lives only in the environment a run on main can enter.

**Then production's read key.**

- **Where:** the Convex dashboard → the **production** deployment (`diligent-guanaco-965`) →
  **Settings** → **Deploy keys** → **Generate a deploy key**: name `github-actions-refresh-read`,
  **No expiration**, **Select none**, then tick only `deployment:data:view`, nothing that writes.
  The read step asks production for nothing but its tables through Convex's data sync endpoint
  (`source.ts`'s `syncTable`): no function, no system query. Then GitHub → **Settings** →
  **Environments** → `convex-dev` → **Add environment secret**: name `REFRESH_SOURCE_KEY`.
- **Why:** the refresh reads production with this key alone, in the one step that reads; the
  workflow refuses any key that doesn't begin `prod:diligent-guanaco-965|`. **That prefix can't
  tell a read-only key from one that can write**: both carry it. So the key must be made with
  `deployment:data:view` alone; nothing in the workflow can check that for you. It lives in the
  `convex-dev` environment beside dev's deploy key, which only a run on main can enter.
- **Seen on 2026-12-21:** a key with only `deployment:data:view` on production begins
  `prod:diligent-guanaco-965|`, like a full key. If one ever begins any other way, the read step
  refuses it by name.
- **Check:** `convex-dev` lists two secrets, `CONVEX_DEPLOY_KEY` and `REFRESH_SOURCE_KEY`, and still
  the branch rule `main` (a run from any other branch can't enter it). The next **Deploy dev** run
  reads *Backend deployed* with the wider key.

### 5.2 The token the page starts the workflow with

- **Where:** GitHub → your avatar → **Settings** → **Developer settings** → **Personal access
  tokens** → **Fine-grained tokens** → **Generate new token**: resource owner you, **Only select repositories** → this one,
  **Repository permissions** → **Actions: Read and write** and nothing else, an expiry of **30
  days**. Then the Convex dashboard → the **dev** deployment → **Settings** → **Environment
  Variables** → `REFRESH_DISPATCH_TOKEN`.
- **What it can do — much more than start a refresh.** GitHub has nothing narrower than Actions
  write. In this repository, acting as you, it can: start any workflow by hand (Deploy production
  and Deploy dev among them, with any inputs); re-run, cancel or force-cancel any run; delete runs
  and their logs; delete artifacts and caches; turn any workflow off or on; approve a fork pull
  request's run; change the OIDC subject template; and read every run, log, artifact and
  environment. It **can't** approve a deployment waiting in `convex-production` (that is the
  Deployments permission), read or change secrets or variables, or push code. So a leak can't
  deploy production on its own, but it can start runs, stop them, and erase their record.
- **Who can read it:** dev's server, and so anyone who can run code on dev: a push to dev (any
  thread's `convex dev --once`) or dev's dashboard. It is never sent to a browser. Never set it on
  production: the preflight fails there while it is set.
- **Check:** on dev's console, **Refresh** no longer says it isn't set up. Put the expiry in your
  calendar: when it lapses the page's press is refused, and a new token goes in the same way.
- **To revoke it** (a leak, or refreshes no longer wanted): GitHub → **Settings** → **Developer
  settings** → **Personal access tokens** → **Fine-grained tokens** → the token → **Delete**; then delete
  `REFRESH_DISPATCH_TOKEN` from dev's **Environment Variables**. The page then says refreshing isn't
  set up. Check **Actions** for runs you didn't start.

### 5.3 (Optional) Production staff whose drawings come to dev

- **Where:** GitHub → **Settings** → **Environments** → `convex-dev` → **Environment secrets** →
  **Add environment secret**: name `REFRESH_STAFF_IDS`, value production's profile ids of the staff
  whose drawn bodies should come to dev, separated by commas (or `none`). A secret, not a variable:
  GitHub prints a step's variables in its public log, and these ids name people. GitHub masks a
  secret only as it is stored, never one id of the list nor the list rewritten without its spaces,
  so the read step masks each id itself and blanks it from every line it shows before it starts.
- **Why:** a refresh leaves out every body drawn on production unless its drawer is named here;
  unset is the same as `none`. Only the refresh's read step reads it. **Optional; the founder
  approved staff drawings crossing (2026-12-17)**, so set it once production's staff have profiles.
- **In this order:** the masking has never run for real in a public log, so it is proven with one
  id before it carries more. The first refresh (step 5.4) runs with the secret unset. Then set it to
  the founder's own id alone and press **Refresh** again; the thread reads that run's raw log
  (**Actions** → **Refresh dev** → the run → the read step's log) for the id, in full and in part.
  Only once it shows nowhere, set the rest.
- **Check:** the next refresh's summary says how many staff's drawings came (counts only, never the
  ids). A value that isn't ids stops the read step by name, before anything is read.

### 5.4 Switch refreshes on

- **Where:** the variables: `REFRESH_DEV` = `on`.
- **Why:** until then a press ends green on GitHub and changes nothing; the page says GitHub didn't
  start it.
- **Check:** press **Refresh** on dev (announce it as you would a dev deploy). The page follows the
  run to *Done*, with each table counted before, copied and after: a table dev's own jobs write
  that changed in the meantime is marked, and the run is still *Done*; a change anywhere else, or
  rows left in a table the copy emptied, ends it *Finished, but it needs a look*, naming the
  tables. **Actions** → **Refresh dev** shows the run, its log counts and table names only.

A refresh and a dev deploy share one lock and never overlap. GitHub keeps one waiting run per lock,
so a third run that queues replaces the one already waiting: a dev deploy canceled that way is
started again by hand (**Deploy dev** → **Run workflow**); a refresh is pressed again.

---

## When something goes wrong

| What failed | The backend | The website | What to do |
|---|---|---|---|
| The gate refused (off, held, not main, CI not green, older than what the backend runs) | unchanged | unchanged | the summary says which; fix it and start a new run |
| The backend couldn't be reached (no answer in time, a network error, a 5xx) while its branch exists | unchanged | unchanged | refused, since the branch can lag behind the backend: start a new run in a few minutes |
| Nobody approved | unchanged | unchanged | approve, or let the run expire |
| The hold was set while the run waited | unchanged | unchanged | reject the waiting run, or cancel a queued one (step 2.4; never one whose backend step has started); if the backend step sees the hold it refuses on its own. When the campaign ends, delete the hold and start a new run |
| **Re-run failed jobs** on a failed backend | unchanged | unchanged | refused: it keeps an earlier attempt's gate. Use **Re-run all jobs**, which runs the gate again, or start a new run |
| The key or link check, something else that could pick the deployment, the deployment that answered, the commit now behind what the backend runs, or `convex deploy` | unchanged | unchanged | read the summary and the log; start a new run once fixed |
| The branch move, refused by GitHub (403 or 422) | **new** | old | run the `gh api` command the summary gives (step 3.1's case; `gh` may need the `workflow` scope), or **Re-run failed jobs** once the cause is fixed: the backend isn't repeated |
| The branch move, any other failure | **new** | old | **Re-run failed jobs**: the backend isn't repeated |
| The branch move, because someone moved the branch | **new** | old | decide which commit should serve; then the hand command or a new run |
| Vercel's build | new | old (the last good build serves) | fix and deploy again, or redeploy on Vercel |
| A Vercel variable changed after the website was built | unchanged | the old value, still | a variable reaches the website only in a new build, and the `production` branch moves only on a new commit. For `skate.report`: Vercel → **Deployments** → the current production deployment → **Redeploy**. For dev's address: a new deployment of branch `dev` (step 4.4's **Create Deployment**) |
| An emergency: what's live is wrong, and the fix is an older commit | live, wrong | live, wrong | go forward: revert the change on main by a pull request, wait for its CI, and deploy that new commit (**Deploy production**; dev deploys itself). Reverting a schema change can fail in its turn: rows written under the new schema since may not fit the old one, and Convex refuses a push whose schema its data doesn't match, so revert to a schema that still accepts them (keep the new field, optional). If only the website is wrong, roll it back in Vercel (**Deployments** → the last good one → **Instant Rollback**) without touching the backend; Vercel then holds new production builds back from the domain until one is promoted. Never a `convex deploy` by hand: it skips CI, the approval and the commit record |

Forward only: each run measures its commit against the one the backend says it runs (the branch,
when it answers without one; a refusal when it can't be reached and the branch exists), so an
older commit is refused rather than deployed: the backend has no rollback. Never cancel a run while
its backend step is running.
