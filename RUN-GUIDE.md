# Run guide

Everything below is copy-paste. Run it in **WSL (Ubuntu)**, not in CMD or PowerShell: if your prompt
says `C:\Users\Mohin`, type `wsl` first.

---

## 0. Put the project in place

Unzip `my-night-shift.zip` and go into it:

```bash
cd ~
unzip -o my-night-shift.zip
cd ~/my-night-shift
```

If you already have `~/my-night-shift` from the old crew, move it out of the way first:

```bash
mv ~/my-night-shift ~/my-night-shift-old
```

Then, after unzipping this one, put it on top of the same GitHub repository, so your SonarQube
project keeps its history and its gate:

```bash
cd ~/my-night-shift
git init
git remote add origin https://github.com/codewithmohin/night-shift.git   # your repo's URL
git fetch origin
git reset --soft origin/main     # keep these new files, continue the old history
git add -A
git commit -m "night shift: omega crew, tirion as the worker, sonarqube gates"
git push
```

`git reset --soft` keeps the new working tree and moves only the branch pointer, so the old crew
files are dropped in the same commit. Check the repo on GitHub: it should show `crew/`, `sample-app/`,
`selftest/` and no `lib/` from the old version. (If the push is refused, `git push -f origin main`
works too: it is your repository and today's work.)

---

## 1. Install and test (2 minutes)

```bash
npm install
npm test
```

You should see `# pass 60` and `# fail 0`. This needs no key and no network.

---

## 2. Fill in `.env` (2 minutes)

```bash
cp .env.example .env
nano .env
```

Fill in:

- `SONAR_TOKEN`: SonarCloud → your avatar → **My Account** → **Security** → **Generate Tokens**.
  Name it `night-shift`, type **User Token**, copy it.
- `SONAR_PROJECT_KEY`: already `codewithmohin_night-shift`. Leave it.
- `OMEGA_LIVE_MODEL`: the model the agents think with. `openai:gpt-4o-mini` works, and so does
  `anthropic:claude-sonnet-4-6` or `google:gemini-2.5-flash`. Put the matching key in
  `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`. If you leave it empty the crew still runs: it uses a
  deterministic offline model instead of a real one.
- `GIT_PUSH=1` so SonarQube can confirm every fix.

Save with `Ctrl+O`, `Enter`, then `Ctrl+X`.

---

## 3. One cycle, before you trust it with a night (5 minutes)

```bash
npm run once
```

Read the last lines. It prints the gate status, the issues it found, what it did and where the
morning report is. With the old repo it will say `0 open` in `sample-app/`, because the sample app is
not pushed yet. That is expected: step 4 fixes it.

---

## 4. Push the project so SonarQube has real work to give it

```bash
git add -A
git commit -m "night shift: omega crew, tirion as the worker, sonarqube gates"
git push
```

Wait about a minute, then look at the SonarQube project. The `sample-app/` folder brings **18 new
issues** and the quality gate goes **red**. That is the starting line, not a mistake: the crew fixes
those issues one per cycle, and the gate goes green again when they are gone.

Check what SonarQube sees:

```bash
npm run once
```

Now it should say `18 open, 18 in scope` and fix the first one. If it says `0 open` again, the
analysis has not run yet: wait a minute and try again.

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

It prints `resume  sample-app: cycle N continues from the saved checkpoint (next: ...)` and finishes
that cycle. The scan and the decision are not repeated, and the issue it had already fixed is not
touched again. That is the whole demo, in two lines of the log.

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

At 11 PM, `--hours 6` means it stops by itself at 5 AM and writes the report.

If the 18 issues run out before the night does, the crew keeps waking every ten minutes, checks the
gate and logs `nothing to fix`. That is honest and fine: the log still shows six hours of work. If
you want more work, add `crew/` and `selftest/` to `includePaths` in `night-shift.config.json` so the
crew also cleans its own code.

---

## 7. In the morning

```bash
npm run report
```

That is `runs/<night>/morning-report.md`: what was fixed, what failed, what needs you, and the gate.
Then push so the log and the report are in the repository:

```bash
git add -A && git commit -m "night shift: the night's log and morning report" && git push
```

Check the SonarQube gate on `main`. If it is green, you are done with the hard part.

---

## 8. Submission checklist

- [ ] Public repo, MIT license, README, no `.env` committed
- [ ] SonarQube Cloud project link, gate green on `main`
- [ ] `runs/<night>/night-shift.log` and `morning-report.md` committed (a 6-hour log)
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
| A fix was thrown away | Read `runs/<night>/cycle-*/verify.json`: the project's own checks failed. That is the gate working. |
| SonarQube has not confirmed a fix | It says `committed, not pushed` or `unconfirmed` in the report. Push, then `npm run report` again. |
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
