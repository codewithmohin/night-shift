# Run guide

Everything below is copy-paste. Run it in **WSL (Ubuntu)**, not in CMD or PowerShell: if your prompt
says `C:\Users\Mohin`, type `wsl` first.

The crew never pushes to `main`. Each night it makes one branch, `crew/night-<timestamp>`, and one
pull request at the end. You merge the pull request in the morning.

---

## 0. Put the project in place

Unzip `night-shift-pr.zip` and go into it:

```bash
cd ~
unzip -o night-shift-pr.zip
cd ~/night-shift
```

If you already have the old folder, move it out of the way first:

```bash
mv ~/night-shift ~/night-shift-old
```

Then put this one on top of the same GitHub repository, so your SonarQube project keeps its history
and its gate. **You** push this, once; the crew never does:

```bash
cd ~/night-shift
git init
git remote add origin https://github.com/codewithmohin/night-shift.git   # your repo's URL
git fetch origin
git reset --soft origin/main     # keep these new files, continue the old history
git add -A
git commit -m "night shift: the crew works on a branch and opens a pull request"
git push
```

`git reset --soft` keeps the new working tree and moves only the branch pointer. If the push is
refused, `git push -f origin main` works too: it is your repository.

---

## 1. Install and test (2 minutes)

```bash
npm install
npm test
```

You should see `# pass 93` and `# fail 0`. This needs no key and no network.

---

## 2. Make the GitHub token (3 minutes)

The crew pushes its branch and opens the pull request with this token.

1. GitHub → your avatar → **Settings** → **Developer settings** → **Personal access tokens** →
   **Fine-grained tokens** → **Generate new token**.
2. **Repository access**: only `codewithmohin/night-shift`. **Permissions**: Repository permissions →
   **Contents: Read and write** and **Pull requests: Read and write**. Nothing else. Generate, copy.
3. Open `.env` (`cp .env.example .env` first, then `nano .env`) and fill in:

- `GITHUB_TOKEN`: the token you just copied.
- `SONAR_TOKEN`: SonarCloud → your avatar → **My Account** → **Security** → **Generate Tokens**,
  type **User Token**.
- `OMEGA_LIVE_MODEL`: `google:gemini-2.5-flash` with `GOOGLE_API_KEY`, or `openai:gpt-4o-mini` with
  `OPENAI_API_KEY`. Empty runs the offline model.
- `GIT_PUSH=1`.

Save with `Ctrl+O`, `Enter`, `Ctrl+X`.

A classic token with the `repo` scope works too, and needs no per-repository setup.

---

## 3. One cycle, before you trust it with a night (5 minutes)

```bash
npm run once
```

Read the last lines. It says which branch it made, what it fixed, and where the morning report is.
Because `sample-app/` is not on GitHub yet, the first run will say `0 open` and open no pull request:
there is nothing to fix and nothing to publish. That is expected.

Check that `main` did not move:

```bash
git log --oneline -3
git branch --show-current        # crew/night-<timestamp>
```

---

## 4. Push the project so SonarQube has real work to give it

```bash
git checkout main
git add -A
git commit -m "night shift: the crew works on a branch and opens a pull request"
git push
```

Wait about a minute, then look at the SonarQube project: `sample-app/` brings **18 new issues** and
the gate goes **red**. That is the starting line, not a mistake.

---

## 5. The pull-the-plug test (record this for the video)

Two terminals. In the first one:

```bash
npm run crew -- --hours 1 --interval 300
```

Wait until it says `fix  sample-app: Tirion is working on ...`, then kill it hard, like a power cut:

```bash
pkill -9 -f "crew/run.mjs"
```

Start it again, exactly the same command:

```bash
npm run crew -- --hours 1 --interval 300
```

It prints `resume  sample-app: cycle N continues from the saved checkpoint (next: ...)`, finishes that
cycle, and **reuses the branch it already made**. No second branch, no second pull request. That is
the whole demo, in two lines of the log.

---

## 6. The night (6 hours)

Plug the laptop in, and stop Windows from sleeping (Settings → System → Power → Screen and sleep →
**Never**), or the run dies with the machine.

```bash
npm run crew -- --hours 6 --interval 600 > night.out 2>&1 &
```

Leave the window open. Watch it whenever you like:

```bash
tail -f runs/*/night-shift.log
```

At 11 PM, `--hours 6` means it stops by itself at 5 AM, opens the pull request, reads that pull
request's own SonarQube gate, and writes the report. It does **not** merge: merging needs `--merge`.

```bash
npm run crew -- --hours 6 --merge     # only if you want it to merge when the gate is OK
```

---

## 7. In the morning

```bash
npm run report
```

The report's **Needs you** section names the pull request, its number and its URL. Then:

1. Open the pull request on GitHub and look at the SonarQube check on it.
2. If you are happy, **Merge pull request**. That is the only merge that touches `main`.
3. Check the SonarQube gate on `main`. If it is green, you are done with the hard part.

The night's log and report are on the branch, so they merge with it. If you want them on `main`
anyway:

```bash
git checkout main && git pull
git add -A && git commit -m "night shift: the night's log and morning report" && git push
```

---

## 8. Submission checklist

- [ ] Public repo, MIT license, README, no `.env` committed
- [ ] SonarQube Cloud project link, gate green on `main`
- [ ] A night's pull request in the repo, and `runs/<night>/night-shift.log` with six hours in it
- [ ] Demo video, 3 minutes max: Tirion building the project, the agents working, the pull-the-plug test
- [ ] Feedback form on Tirion and Omega
- [ ] X and LinkedIn posts, tagging Sonar, Future AGI and WeMakeDevs
- [ ] Star Omega on GitHub (separate prize draw)

---

## If something goes wrong

| Symptom | What to do |
| --- | --- |
| `Tirion did not answer` | Run `tirion --version` in the same terminal. If it is missing, install it, or set `TIRION_BIN` to its full path in `.env`. |
| `cannot read the quality gate` | `SONAR_TOKEN` or `SONAR_PROJECT_KEY` is wrong in `.env`. The token needs Browse rights on the project. |
| `the git tree has uncommitted changes` | Commit or stash your work first. The crew commits fixes itself, so it needs a clean start. |
| `the token cannot open pull requests` | The token is missing **Pull requests: Read and write** (fine-grained) or the `repo` scope (classic). The branch is still pushed: open the pull request by hand, or fix the token and run again. |
| `no GITHUB_TOKEN in .env` | The branch was pushed and no pull request was opened. Add the token and run the crew again; it finds the branch and opens the pull request. |
| A fix was thrown away | Read `runs/<night>/cycle-*/verify.json`: the project's own checks failed. That is the gate working. |
| SonarQube has not confirmed a fix | It says `committed, waiting for SonarQube`. The pull request's analysis has not appeared yet: open the night's pull request on SonarQube and check whether it has been analysed. |
| The pull request gate is not OK | The crew did not merge, by design. Open the pull request, read the new issues SonarQube found on it, and merge only when you are happy. |
| The gate is red and you need to submit now | `npm run reset -- --drop --yes` removes `sample-app/` and commits, which takes the seeded issues out of the project. Then push. |
| You want the crew's own code cleaned instead | Set `includePaths` in `night-shift.config.json` to `["crew/", "selftest/"]`. |

### If SonarQube flags the crew's own code

The gate is measured on new code. If it reports something in `crew/`, you have two honest options:

1. Let the crew fix it: change `includePaths` in `night-shift.config.json` to `["crew/", "selftest/"]`
   and run `npm run once`. That is the product doing its job on itself.
2. Fix it by hand in Tirion, which is what the tool is for.

A security *hotspot* on the `child_process` calls is expected and safe to review as **Safe**: the crew
runs `tirion`, `npm` and `git` with a fixed argument list and no shell, and the work order travels on
stdin, never on the command line.
