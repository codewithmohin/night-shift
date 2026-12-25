# crew/github.mjs: fix the root cause, not the rule

The crew closed S7044 and the same flaw came back as S5144 and S8476 on line 72. The fix it wrote
only ran encodeURI on the path, so the request URL was still built from unchecked input.

This version builds every request URL in one place and refuses anything that is not a plain GitHub
API path on the API host.

## What changed

1. The API base is trimmed with a loop, so there is no backtracking regex left.
2. `requestUrl()` replaces the encodeURI block: the path must match `^/[A-Za-z0-9._~\-/%?=&:+,]*$`,
   must not contain `..`, and the finished URL must keep the API host as its origin. Otherwise it
   throws `unsafe-path` and nothing is sent.

## Apply

    cd ~/night-shift-omega/my-night-shift
    git checkout main
    git pull
    python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall('.')" ~/night-shift-request-url-fix.zip
    npm test
    git add -A
    git commit -m "fix: build GitHub request URLs in one validated place"
    git push

Then wait two minutes and open the SonarQube project page. Quality gate should read Passed.
If npm test fails, do not push: send me the failure text.
