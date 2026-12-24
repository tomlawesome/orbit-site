#!/bin/sh
# Test for the nightly docs import, which is two scripts in two jobs (#18).
#
# tools/ci/nightly-import.sh (job `import_docs`) installs the two npm packages
# from the lockfile (npm ci, scripts off, in tools/) and runs the import. It
# holds no secret: it makes no git push and no API call, and nothing in it
# names the token. Part 1 runs it with a fake token in its environment and
# checks that nothing reads, prints, writes or sends it.
#
# tools/ci/nightly-publish.sh (job `publish_docs`) asks GitLab (with the import
# token) which job made the artifact, downloads that archive itself with its job
# token, opens it entry by entry, and refuses it unless it is exactly what the
# import writes and the shape the import gives it; then it pushes a branch,
# opens a merge request and sets it to merge itself, closes the older ones, and
# sweeps stale branches. It also refuses to run in an environment that is not
# the pinned one. Part 2 runs it against a fake GitLab with good and hostile
# archives.
#
#   sh tools/ci/nightly-import-test.sh      run from anywhere inside the repository
#
# Part 2 also tries the git config the runner's own clone writes (#57, #60):
# the runner copies its template config into .git/config and adds an
# include.path to <checkout>.tmp/.gitlab-runner.ext.conf (holding its own keys
# and lfs.repositoryformatversion: runnerinc). That is the only include
# accepted: the value must be exactly that absolute path, a regular file, not a
# symlink, with that real path. Anything else is refused naming include.path:
# another file in <checkout>.tmp/ (incevil, incgtpl), a sibling folder with the
# same prefix (incsib), a path with .. (incdots, incdotsame), <checkout>.tmp as
# a symlink (incdirlink), the file as a symlink (inclink), a relative path that
# means something else from .git/ (increlcwd, increl), one into the work tree
# (incwork) or .git (incgit), a missing file (include), a file elsewhere
# (incelse), a value with a tab in it (inctab); any includeIf is refused too
# (includeif). Keys in the accepted file are judged by the allowlist (incssh
# core.sshCommand, incfsmon core.fsmonitor, incfilter filter.x.clean); a nested
# include is refused, naming its key (incnest, incnestmiss). An include cycle stops the job
# with "could not list" (inccycle). A value with a newline in it is one value,
# not two keys (nlval accepted, nlreal refused for its real core.sshCommand).
# No file is left in TMPDIR after a refused run.
#
# Pictures (#72): the import copies each upstream picture into assets/docs/img/,
# so the archive may carry that folder and files assets/docs/img/<16 hex>.(png|jpg|webp|gif) of
# at most 1 MiB, each a real picture of its extension and used by a page, and nothing else under
# it (pic and the pic* scenarios below); the entry limit follows the number N of sources in
# tools/docs-sources.json: N pages, the index and 16*N pictures (picsmax accepted, pictoomany refused); and the merge request's assets/docs/img/ is
# exactly the archive's: a picture the import no longer writes is deleted (picgone, picswap).
#
# Warnings (#82): the import job also hands on import-warnings.txt (one warning per line,
# repo<TAB>path<TAB>kind<TAB>message), required in the archive and checked line by line; the
# publish then rewrites the one standing "Docs import warnings" issue the token's own user wrote
# (warn-* scenarios, W1-W10). Every other archive carries the file empty.
#
# Runs on a scratch copy of the current commit, so the checkout is untouched.
# npm, node, git, curl and sleep are shims first on PATH that log what they were
# called with; nothing touches the network.
set -eu

root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
aux=$(mktemp -d)          # shims, state and logs; outside the scratch repo
trap 'rm -rf "$tmp" "$tmp.tmp" "$tmp.tmpX" "$tmp.elsewhere" "$aux"' EXIT

git -C "$root" archive HEAD | tar -x -C "$tmp"
# Hermetic and date-free (#159, T-F3): the committed translations carry stamps of their own day, and the translation
# lag step judges them against the clock, so a scenario would see the real pages as stalled once the committed
# English is 36 hours old. Every scenario sees only the translation state it makes (mklag, mktr.py), and a run that
# sets no clock gets one pinned to its own English (run_push).
rm -rf "$tmp/assets/docs-i18n"
# and every scenario starts from the old layout, whichever is committed (#201); the new one's scenarios build it themselves
node "$root/tools/ci/docs-old-layout.mjs" "$tmp/assets/docs"
# a second, untouched copy: the publish script pins its host, and the copy under
# test is given the test's (the pin itself is tried on the untouched one)
mkdir "$aux/pristine"; git -C "$root" archive HEAD | tar -x -C "$aux/pristine"
sed -i 's/^EXPECT_HOST=.*/EXPECT_HOST=gitlab.invalid/' "$tmp/tools/ci/nightly-publish.sh"
cd "$tmp"
git init -q
git add -A
# --no-verify: the host's own commit hooks must not judge the made-up values the cases plant (#114)
git -c user.name=t -c user.email=t@t commit -q --no-verify -m base
base=$(git rev-parse --abbrev-ref HEAD)
realgit=$(command -v git)
realnode=$(command -v node)
basecommit=$(git rev-parse HEAD)
appendfile=$(git ls-files assets/docs | head -n 1)
cp .git/config "$aux/config.orig"
cp -R assets/docs "$aux/docs-head"
realpython=$(command -v python3)

fake=not-a-real-token-test-only
fakejob=not-a-real-job-token-test-only
mkdir scratch-tmp

failed=0
check() { # check <description> <condition: 0 = held>
  if [ "$2" -eq 0 ]; then
    echo "ok   $1"
  else
    echo "FAIL $1"
    failed=1
  fi
}
# back to a clean copy of the commit
reset_tree() {
  cp "$aux/config.orig" .git/config
  [ ! -L assets/docs ] || rm -f assets/docs
  "$realgit" checkout -q -f "$base"
  "$realgit" reset -q --hard "$basecommit"
  rm -f evil.txt import-warnings.txt; find assets -type p -delete
  "$realgit" clean -qfd -e scratch-tmp
  for b in $("$realgit" for-each-ref --format='%(refname:short)' 'refs/heads/docs/import-*'); do
    "$realgit" branch -q -D "$b"
  done
  cp "$aux/config.orig" .git/config
  find .git/hooks -type f ! -name '*.sample' -delete
  rm -f .git/fsm .git/info/attributes .git/inc.cfg
  rm -rf "$PWD.tmp" "$PWD.tmpX" "$PWD.elsewhere"   # the runner's folder beside the checkout, and look-alikes
}

# What the runner's artifact upload would hold, good and hostile. mkzip.py <out>
# <docs dir> <scenario>: the pages of the commit, with one change (a summary) so
# there is something new, and for a hostile scenario one thing wrong.
cat > "$aux/mkzip.py" <<'PY'
import hashlib, json, os, struct, sys, zipfile, zlib
def png(seed):  # a real 1x1 PNG whose pixel colour is the seed
    def ch(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(bytes([0, seed & 255, (seed >> 8) & 255, (seed >> 16) & 255]))) + ch(b'IEND', b'')
def jpg(seed): return bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, seed & 255, 0xff, 0xd9])
def gif(seed): return b'GIF89a' + bytes([1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, seed & 255, 0, 0x3b])
def webp(seed):
    tail = b'WEBPVP8L' + bytes([5, 0, 0, 0, 0x2f, 0, 0, 0, seed & 255, 0])
    return b'RIFF' + struct.pack('<I', len(tail)) + tail
def pad(head, size): return head + b'\0' * (size - len(head))
MIB = 1048576
def pname(b, ext): return hashlib.sha256(b).hexdigest()[:16] + '.' + ext
# the page whose second section takes the added html: readme.json, or, if an import wrote it with
# fewer than two sections, the first page that has two (--page <docs dir> prints it for the checks)
def page_of(src):
    pages = [n for n in sorted(os.listdir(src)) if n.endswith('.json') and n != 'index.json']
    return next(n for n in ['readme.json'] + pages if n in pages and len(json.load(open(os.path.join(src, n)))['sections']) >= 2)
if sys.argv[1] == '--page':
    print(page_of(sys.argv[2])); sys.exit(0)
# --head <repo dir> <scenario>: the pictures the checkout (main) already holds, before the import
if sys.argv[1] == '--head':
    repo, sc = sys.argv[2:4]
    os.makedirs(os.path.join(repo, 'assets/docs/img'), exist_ok=True)
    for b in (png(90), png(91)):   # 90 will be dropped by the next import, 91 kept
        open(os.path.join(repo, 'assets/docs/img', pname(b, 'png')), 'wb').write(b)
    sys.exit(0)
out, src, sc = sys.argv[1:4]
open(out + '.imgs', 'w').close()
files = {n: open(os.path.join(src, n), 'rb').read() for n in sorted(os.listdir(src)) if n != 'img'}
page = page_of(src)
extra = []   # (name, data, unix mode)
def edit(name, fn):
    j = json.loads(files[name]); fn(j); files[name] = json.dumps(j, separators=(',', ':')).encode()
if sc not in ('nothing', 'warn-none'):
    edit('administration.json', lambda j: j['sections'][0].update(summary=j['sections'][0]['summary'] + ' (changed)'))
REG, LNK, CHR = 0o100644, 0o120777, 0o020644
if sc == 'symlinkfile': extra.append(('assets/docs/readme.json', b'/etc/hostname', LNK)); del files['readme.json']
if sc == 'device': extra.append(('assets/docs/readme.json', b'', CHR)); del files['readme.json']
if sc == 'traversal': extra.append(('assets/docs/../../tools/ci/nightly-publish.sh', b'echo pwned', REG))
if sc == 'absolute': extra.append(('/etc/x.json', b'{}', REG))
if sc == 'outside': extra.append(('tools/ci/serve.mjs', b'x', REG))
if sc == 'subdir': extra.append(('assets/docs/sub/x.json', b'{}', REG))
if sc == 'badtype': extra.append(('assets/docs/evil.html', b'<p>x</p>', REG))
if sc == 'webp': extra.append(('assets/docs/pic.webp', b'RIFF', REG))
if sc == 'badname': extra.append(('assets/docs/Evil.json', b'{}', REG))
if sc == 'unknown': extra.append(('assets/docs/other.json', b'{}', REG))
if sc == 'dup': extra.append(('assets/docs/readme.json', files['readme.json'], REG))
if sc == 'missing': del files['security.json']
if sc == 'toolarge': files['administration.json'] = b' ' * 3000000
if sc == 'toomuch':
    for n in ['administration.json', 'installing.json', 'launcher.json', 'readme.json', 'operating.json']: files[n] = b' ' * 1900000
if sc == 'notjson': files['readme.json'] = b'{'
if sc == 'notobject': files['readme.json'] = b'[]'
if sc == 'xss': edit('index.json', lambda j: j['sources'][0].update(c='#fff"><img src=x onerror=alert(1)>'))
if sc == 'badid': edit(page, lambda j: j['sections'][1].update(id='a"b'))
if sc == 'extrakey': edit('readme.json', lambda j: j['sections'][0].update(onclick='x'))
# a page whose section html carries script-capable markup (the lint refuses it, and so must the publish)
def addhtml(extra): edit(page, lambda j: j['sections'][1].update(html=j['sections'][1]['html'] + extra))
if sc == 'scriptel': addhtml('<script>alert(1)</script>')
# (#72: its src is the mark, a picture the shape check allows, so only the handler is wrong)
if sc == 'handler': addhtml('<p><img src="assets/img/mark.svg" onerror="alert(1)"></p>')
if sc == 'jsurl': addhtml('<p><a href="jav&#x61;script:alert(1)">x</a></p>')
if sc == 'svgel': addhtml('<svg onload="alert(1)"></svg>')
# the control: harmless html that only looks like the above (entities, "on x=" and data: in prose)
if sc == 'benign': addhtml('<p>Use <a href="https://example.com/a?b=1&amp;c=2">link</a> and <code>one = 1</code> on a=b, data: x</p>')
# pictures (#72): (name, data, mode) entries under assets/docs/img/, and the page html that uses them;
# first the pictures the commit already holds, laid out as the import's artifact holds them
head = sorted(os.listdir(os.path.join(src, 'img'))) if os.path.isdir(os.path.join(src, 'img')) else []
pics = [(n, open(os.path.join(src, 'img', n), 'rb').read(), REG) for n in head]
def usepics(names):
    addhtml(''.join('<p><img src="assets/docs/img/%s" alt="" loading="lazy"></p>' % n for n in names))
def addpic(data, ext, used=True, name=None, mode=REG):
    n = name or pname(data, ext); pics.append((n, data, mode))
    if used: usepics([n])
    return n
imgdir = True
if sc in ('pic', 'picnodir'): addpic(png(1), 'png'); imgdir = sc == 'pic'
if sc == 'picall': addpic(png(2), 'png'); addpic(jpg(3), 'jpg'); addpic(gif(4), 'gif'); addpic(webp(5), 'webp')
if sc == 'pic1mib': addpic(pad(b'\x89PNG\r\n\x1a\n', MIB), 'png')
NSRC = len(json.load(open('tools/docs-sources.json')))   # N pages; the limit is 16*N pictures in all
if sc == 'picsmax':   # 16*N in all, with the commit's own
    for i in range(16 * NSRC - len(head)): addpic(png(1000 + i), 'png')
if sc == 'pictoomany':
    for i in range(16 * NSRC + 1 - len(head)): addpic(png(1000 + i), 'png')
if sc == 'picswap': addpic(png(91), 'png'); addpic(png(92), 'png')
# the same as `pic`, with one thing wrong each
if sc == 'picsvg': addpic(b'<svg xmlns="http://www.w3.org/2000/svg"/>', 'svg', used=False)
if sc == 'picupper': addpic(png(1), 'png', name=pname(png(1), 'png').upper().replace('.PNG', '.png'))
if sc == 'picjpeg': addpic(jpg(3), 'jpeg')
if sc == 'pictoolarge': addpic(pad(b'\x89PNG\r\n\x1a\n', MIB + 1), 'png')
if sc == 'picmismatch': addpic(jpg(3), 'png')
if sc == 'picunused': addpic(png(1), 'png', used=False)
if sc == 'picsymlink': addpic(b'/etc/hostname', 'png', name=pname(png(1), 'png'), mode=LNK)
if sc == 'picsub': pics.append(('sub/' + pname(png(1), 'png'), png(1), REG)); usepics(['sub/' + pname(png(1), 'png')])
if sc == 'picbadsrc': addpic(png(1), 'png'); usepics(['../../../index.html'])
if sc == 'picraw': addpic(png(1), 'png'); addhtml('<p><img src="https://raw.githubusercontent.com/tomlawesome/orbit/main/docs/a.png" alt=""></p>')
# the new layout (#201 step 1, the readers): the index loses `text`, search.json holds it; a page may carry `pictures`,
# and a picture's WebP copy is assets/docs/img/<16 hex>-<width>.webp. nl is a good one; each nl* below has one thing wrong
def nl_files():
    idx = json.loads(files['index.json'])
    files['search.json'] = json.dumps({'sources': [{'slug': s['slug'], 'sections': [{'id': x['id'], 'text': x['text']} for x in s['sections']]} for s in idx['sources']]}, separators=(',', ':')).encode()
    for s in idx['sources']:
        for x in s['sections']: del x['text']
    files['index.json'] = json.dumps(idx, separators=(',', ':')).encode()
def nl_pic(table_v, copy=b'', copy_w=1440, named=True):
    n = addpic(png(201), 'png')
    edit(page, lambda j: j.update(pictures={n: {'w': 2880, 'h': 1800, 'v': table_v}}))
    if copy: pics.append((n[:16] + '-%d.webp' % copy_w, copy, REG))
    return n
if sc == 'nl': nl_files(); nl_pic([1440], webp(7))
if sc == 'nlnocopy': nl_files(); nl_pic([])
if sc == 'nlorphan': nl_files(); nl_pic([], webp(7))
if sc == 'nlnotwebp': nl_files(); nl_pic([1440], b'this is not a webp')
if sc == 'nlpng': nl_files(); nl_pic([1440], png(202))
if sc == 'nlmixed': nl_files(); nl_pic([1440], webp(7)); edit('index.json', lambda j: j['sources'][0]['sections'][0].update(text='x'))
if sc == 'nlnosearch': nl_files(); del files['search.json']
if sc == 'nlbadid': nl_files(); edit('search.json', lambda j: j['sources'][0]['sections'][0].update(id='ghost'))
if sc == 'picasfile': extra.append(('assets/docs/img', b'x', REG)); imgdir = False; pics.clear()   # no folder, so none of the commit's pictures
if sc == 'notzip':
    open(out, 'wb').write(b'this is not a zip archive'); sys.exit(0)
# the warnings file (#82): import-warnings.txt at the archive's root, as the import job's artifact paths hand it
# on; empty unless the scenario carries warnings, and absent for warn-missing
srcs = json.load(open('tools/docs-sources.json'))
S0, S1 = srcs[0], srcs[1]
def wl(s, kind, msg): return '%s\t%s\t%s\t%s\n' % (s['repo'], s['path'], kind, msg)
one = wl(S0, 'link-dropped', 'link dropped, its text kept: scheme "javascript" is not http, https or mailto: javascript:x')
warnings = {
    'warn-some': wl(S0, 'link-cleaned', 'link address cleaned (tab, newline or edge control characters removed): https://example.com/one')
        + one + wl(S1, 'picture-not-copied', ('picture not copied: WIDE ' + 'y' * 300)[:300]),
    'warn-mention': wl(S0, 'link-dropped', '@someone #1 !2 Closes #1 /close') + wl(S0, 'link-dropped', '/close @someone'),
    'warn-fence': wl(S0, 'link-dropped', 'a ```` b ' + '`' * 12 + ' c'),
    'warn-control': wl(S0, 'link-cleaned', 'fine') + wl(S0, 'link-dropped', 'esc \x1b[31m red'),
    'warn-bidi': wl(S0, 'link-cleaned', 'fine') + wl(S0, 'link-dropped', 'rtl \u202e txt'),
    'warn-badrepo': wl({'repo': 'someone/else', 'path': S0['path']}, 'link-dropped', 'x'),
    'warn-badkind': wl(S0, 'link-evil', 'x'),
    'warn-sized': wl(S0, 'picture-not-sized', 'picture docs/img/broken.png could not be read: not sized, no copy') + one,
    'warn-skip': wl(S0, 'skip-unmatched', 'skip heading "Screenshots" is not a second-level heading of the file'),
    'warn-long': wl(S0, 'link-dropped', 'z' * (401 - len(wl(S0, 'link-dropped', '')) + 1)),
    'warn-many': ''.join(wl(S0, 'link-dropped', 'n%d' % i) for i in range(201)),
    'warn-max': ''.join(wl(S0, 'link-dropped', 'n%d' % i) for i in range(200)),
}
for s1 in ('warn-apifail', 'warn-reopen', 'warn-lookalike', 'warn-two'): warnings[s1] = one
def zi(name, mode):
    z = zipfile.ZipInfo(name); z.external_attr = mode << 16; z.compress_type = zipfile.ZIP_DEFLATED; return z
with zipfile.ZipFile(out, 'w') as z:
    for d in ('assets/', 'assets/docs/') + (('assets/docs/img/',) if pics and imgdir else ()):    # the directory entries a runner's archive carries
        z.writestr(zi(d, 0o040755), b'')
    for n, data in files.items(): z.writestr(zi('assets/docs/' + n, REG), data)
    if sc != 'warn-missing': z.writestr(zi('import-warnings.txt', REG), warnings.get(sc, '').encode('utf-8'))
    for n, data, mode in extra: z.writestr(zi(n, mode), data)
    for n, data, mode in pics: z.writestr(zi('assets/docs/img/' + n, mode), data)
# the pictures a good archive carries, for the test to compare with the merge request's
open(out + '.imgs', 'w').write(''.join(n + '\n' for n, d, m in sorted(pics)))
PY
# the page the scenarios add html to, and the pictures the commit already holds (none before #72's first import)
page=$("$realpython" -W ignore "$aux/mkzip.py" --page "$aux/docs-head")
# shellcheck disable=SC2012 # lists a scratch directory whose file names this test wrote itself
headpics=$(ls "$aux/docs-head/img" 2>/dev/null | sort || true)
nhead=$(printf '%s' "$headpics" | grep -c . || true)

# ---------------------------------------------------------------- part 1 --
# The import job. A fake token is in its environment, as if the variable had
# been left unscoped: the script must still never read, print, write or send it.
j1="$aux/j1"; mkdir -p "$j1/bin"
cat > "$j1/bin/npm" <<'SHIM'
#!/bin/sh
echo "npm cwd=$PWD $*" >> "$J1LOG"
exit 0
SHIM
cat > "$j1/bin/node" <<'SHIM'
#!/bin/sh
case "$*" in
  *import-docs.mjs*)
    echo "node cwd=$PWD $*" >> "$J1LOG"
    case "$SCENARIO" in
      changed) APPEND_FILE=$(ls assets/docs/*.json | head -n 1) "$REAL_NODE" -e '
        const fs = require("fs"), f = process.env.APPEND_FILE;
        const j = JSON.parse(fs.readFileSync(f, "utf8")); j.imported = process.pid;
        fs.writeFileSync(f, JSON.stringify(j));' ;;
      empty) rm -f assets/docs/*.json ;;
      writesearch) printf '{"sources":[],"made":"by the import"}' > assets/docs/search.json ;;   # an importer on the new layout
    esac
    # the import writes its warnings file (#82): import-warnings.txt, or the file --warnings names
    w=import-warnings.txt; prev=
    for a in "$@"; do [ "$prev" != --warnings ] || w=$a; prev=$a; done
    [ "$SCENARIO" = nowarnfile ] || : > "$w"
    exit 0 ;;
esac
exec "$REAL_NODE" "$@"
SHIM
# any call to curl is a failure of the design: this half makes no API call
cat > "$j1/bin/curl" <<'SHIM'
#!/bin/sh
echo "curl $*" | sed "s/$FAKE/<token>/g" >> "$J1LOG"
exit 22
SHIM
cat > "$j1/bin/git" <<'SHIM'
#!/bin/sh
echo "git $*" >> "$J1LOG"
exec "$REAL_GIT" "$@"
SHIM
chmod +x "$j1"/bin/*

run_job1() { # run_job1 <outfile> <DRY_RUN value> <scenario>
  : > "$j1/log"
  rc=0
  env ORBIT_SITE_IMPORT_TOKEN="$fake" PATH="$j1/bin:$PATH" J1LOG="$j1/log" FAKE="$fake" \
    REAL_GIT="$realgit" REAL_NODE="$realnode" SCENARIO="$3" DRY_RUN="$2" TMPDIR="$tmp/scratch-tmp" \
    sh tools/ci/nightly-import.sh > "$1" 2>&1 || rc=$?
}

# Run 1: a real run (in the checkout), nothing changed.
out=$(mktemp)
run_job1 "$out" "" nothing
rc1=$rc
rc=0; [ "$rc1" -eq 0 ] && grep -q '^assets/docs: [1-9][0-9]* files' "$out" || rc=1
check "job 1: an import exits 0 and reports the pages it wrote (exit $rc1)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
npm_lines=$(grep '^npm ' "$j1/log" || true)
node_lines=$(grep '^node ' "$j1/log" || true)
rc=0; [ "$(printf '%s' "$npm_lines" | grep -c '^npm ' || true)" -eq 1 ] || rc=1
check "job 1: npm ran exactly once" "$rc"
rc=0; [ "$(printf '%s' "$node_lines" | grep -c '^node ' || true)" -eq 1 ] || rc=1
check "job 1: node ran exactly once" "$rc"
rc=0; printf '%s\n' "$npm_lines" | grep -q ' ci ' || rc=1
check "job 1: the install is npm ci (from the lockfile)" "$rc"
rc=0; printf '%s\n' "$npm_lines" | grep -q -e '--ignore-scripts' || rc=1
check "job 1: the install runs with --ignore-scripts" "$rc"
rc=0; printf '%s\n' "$npm_lines" | grep -q -e '--prefix tools' || rc=1
check "job 1: the install goes into tools/ (--prefix tools)" "$rc"
rc=0; ! printf '%s\n' "$npm_lines" | grep -q -e 'marked@' -e 'sharp@' || rc=1
check "job 1: the install names no package version (they live in tools/package.json)" "$rc"
rc=0; printf '%s\n' "$node_lines" | grep -q "cwd=$tmp .*tools/import-docs\.mjs\$" || rc=1
check "job 1: the import is node tools/import-docs.mjs, in the checkout" "$rc"
rc=0; ! grep -q '^curl ' "$j1/log" || rc=1
check "job 1: no API call (curl was not run)" "$rc"
rc=0; ! grep -q -e '^git .*push' -e '^git .*https\?://' "$j1/log" || rc=1
check "job 1: no git push, and no git command with a URL" "$rc"
rc=0; ! grep -q '^git ' "$j1/log" || rc=1
check "job 1: a real run runs no git at all" "$rc"
rc=0; ! grep -rq "$fake" "$out" "$j1/log" "$tmp/scratch-tmp" || rc=1
check "job 1: the token is not in the output, a log or the scratch directory" "$rc"
rc=0; ! grep -q 'ORBIT_SITE_IMPORT_TOKEN' tools/ci/nightly-import.sh || rc=1
check "job 1: the script does not name the token" "$rc"
rc=0; [ -z "$("$realgit" status --porcelain --untracked-files=no)" ] || rc=1
check "job 1: with nothing changed, no tracked file moved" "$rc"

# Run 2: the import writes nothing -> the job fails rather than hand on an empty artifact.
run_job1 "$out" "" empty
rc2=$rc
rc=0; [ "$rc2" -ne 0 ] && grep -q 'wrote no pages' "$out" || rc=1
check "job 1: an import that writes no pages fails (exit $rc2)" "$rc"
reset_tree

# Run 3: a dry run, the import changes a page. It reports, in a copy.
run_job1 "$out" 1 changed
rc3=$rc
rc=0; [ "$rc3" -eq 0 ] && grep -q 'DRY_RUN: would hand on a changed assets/docs' "$out" \
  && grep -q "$appendfile" "$out" || rc=1
check "job 1: a dry run reports what it would hand on (exit $rc3)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ -z "$("$realgit" status --porcelain --untracked-files=no)" ] && ! grep -q "cwd=$tmp " "$j1/log" || rc=1
check "job 1: a dry run leaves the checkout alone and works in a copy" "$rc"
rc=0; ! grep -q '^curl ' "$j1/log" && ! grep -v '^git archive' "$j1/log" | grep -q '^git ' || rc=1
check "job 1: a dry run makes no API call and runs only git archive" "$rc"
rc=0; ! grep -rq "$fake" "$out" "$j1/log" || rc=1
check "job 1: a dry run does not show the token" "$rc"

# Run 4: a dry run, nothing changed.
run_job1 "$out" 1 nothing
rc4=$rc
rc=0; [ "$rc4" -eq 0 ] && grep -q 'DRY_RUN: nothing new' "$out" || rc=1
check "job 1: a dry run with nothing changed says so (exit $rc4)" "$rc"
reset_tree

# Run 4a (#201): the checkout's assets/docs holds a search.json (main is on the new layout). An importer that writes the
# old layout and never touches it leaves none in assets/docs; one that writes a search.json leaves the new one.
printf '{"sources":[],"made":"by an earlier night"}' > assets/docs/search.json
run_job1 "$out" "" nothing
rc5=$rc
rc=0; [ "$rc5" -eq 0 ] && [ ! -e assets/docs/search.json ] || rc=1
check "job 1: an import that writes the old layout leaves no search.json in assets/docs (exit $rc5)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
reset_tree
printf '{"sources":[],"made":"by an earlier night"}' > assets/docs/search.json
run_job1 "$out" "" writesearch
rc5=$rc
rc=0; [ "$rc5" -eq 0 ] && grep -q 'by the import' assets/docs/search.json && ! grep -q 'earlier night' assets/docs/search.json || rc=1
check "job 1: an import that writes a search.json leaves that one, the new one (exit $rc5)" "$rc"
reset_tree

# Run 4b (#82): an import that leaves no import-warnings.txt fails the job, naming the file.
run_job1 "$out" "" nowarnfile
rcw=$rc
rc=0; [ "$rcw" -ne 0 ] && grep -q 'import-warnings.txt' "$out" || rc=1
check "W job 1: an import that writes no import-warnings.txt fails, naming it (exit $rcw)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
reset_tree

# ---------------------------------------------------------------- part 2 --
# The publish job. Shims on PATH stand in for GitLab (curl), the GitLab remote
# (git push to an https URL), npm (which must never be called) and the wait
# between attempts (sleep). node is the real one, logged. The artifact is what
# the checkout's assets/docs holds when the script starts, as after the runner
# unpacks it; each scenario prepares it, good or hostile.
pbin="$aux/bin"
mkdir -p "$pbin"
cat > "$pbin/npm" <<'SHIM'
#!/bin/sh
echo "npm $*" >> "$STATE/npm.log"
exit 1
SHIM
cat > "$pbin/node" <<'SHIM'
#!/bin/sh
# logs every call (the publish runs node only for -e, never a file), and notes if
# a token file (the header or the credential file) is on disk while node runs
echo "node $1" >> "$STATE/node.log"
if find "$TMPDIR" \( -name hdr -o -name cred \) 2>/dev/null | grep -q .; then
  echo "token file on disk during node" >> "$STATE/node-bad.log"
fi
exec "$REAL_NODE" "$@"
SHIM
cat > "$pbin/git" <<'SHIM'
#!/bin/sh
# Real git, except a push to an https URL: that is GitLab, and is only logged.
# Every call is logged with whether the token was in its environment and whether
# hooks and fsmonitor were switched off on its command line (never the token).
h=n; case " $* " in *" core.hooksPath=/dev/null "*) h=y ;; esac
f=n; case " $* " in *" core.fsmonitor=false "*) f=y ;; esac
t=UNSET; [ -z "${ORBIT_SITE_IMPORT_TOKEN+x}" ] || t=SET
echo "git $t hooks=$h fsm=$f $*" >> "$STATE/git.log"
case "$1" in
  push) ;;
  *) case " $* " in *" push "*) ;; *) exec "$REAL_GIT" "$@" ;; esac ;;
esac
case "$*" in
  *https://*) echo "git $*" | sed "s/$FAKE/<token>/g" >> "$STATE/shim.log"
    [ "$SCENARIO" != pushfail ] || { echo "remote: HTTP 403" >&2; exit 1; }
    exit 0 ;;
esac
exec "$REAL_GIT" "$@"
SHIM
cat > "$pbin/sleep" <<'SHIM'
#!/bin/sh
# whether the header file (named hdr, under TMPDIR) is on disk during the wait
if find "$TMPDIR" -name hdr 2>/dev/null | grep -q .; then h=present; else h=absent; fi
echo "sleep $* hdr=$h" >> "$STATE/shim.log"
exit 0
SHIM
cat > "$pbin/curl" <<'SHIM'
#!/bin/sh
# A small imitation of curl against a fake GitLab. Logs method, path and data
# arguments to $STATE/api.log; never the contents of a header file.
method=GET; url=; fail=; failbody=; outf=; wfmt=; data=; hdr=no; kind=none; tflags=; connfail=; ismerge=
takes() { # takes <flag> <value>
  case $1 in
    X) method=$2 ;;
    o) outf=$2 ;;
    w) wfmt=$2 ;;
    d|data-urlencode|data|data-raw) data="$data|$2" ;;
    H|header) # only whether a -H @file carries the token is kept, never the token
      case $2 in
        @*) hfile=${2#@}
            if [ -f "$hfile" ] && grep -q "^PRIVATE-TOKEN: $FAKE\$" "$hfile"; then hdr=yes; kind=import
        elif [ -f "$hfile" ] && grep -q "^JOB-TOKEN: $FAKE_JOB\$" "$hfile"; then kind=job; fi ;;
      esac ;;
    m|max-time) tflags="$tflags max-time" ;;
    connect-timeout) tflags="$tflags connect-timeout" ;;
    *) echo "curl: ignored $1 $2" >> "$STATE/api.log" ;;
  esac
}
while [ $# -gt 0 ]; do
  a=$1; shift
  case $a in
    --) while [ $# -gt 0 ]; do url=$1; shift; done ;;
    --fail) fail=1 ;;
    --fail-with-body) fail=1; failbody=1 ;;
    --request) takes X "$1"; shift ;;
    --output) takes o "$1"; shift ;;
    --write-out) takes w "$1"; shift ;;
    --header) takes H "$1"; shift ;;
    --data-urlencode|--data|--data-raw|--max-time|--retry|--connect-timeout|--retry-delay|--max-filesize)
      case $a in
        --data-urlencode|--data|--data-raw|--max-time|--connect-timeout) takes "${a#--}" "$1" ;;
      esac; shift ;;
    --max-time=*) takes max-time "${a#*=}" ;;
    --connect-timeout=*) takes connect-timeout "${a#*=}" ;;
    --*=*) ;;
    --*) echo "curl: ignored flag $a" >> "$STATE/api.log" ;;
    -?*)
      rest=${a#-}
      while [ -n "$rest" ]; do
        c=${rest%"${rest#?}"}; rest=${rest#?}
        case $c in
          f) fail=1 ;;
          s|S|L|k|v|i|g|q) ;;
          X|H|o|w|d|m)
            if [ -n "$rest" ]; then val=$rest; rest=; else val=$1; shift; fi
            takes "$c" "$val" ;;
          *) echo "curl: ignored flag -$c" >> "$STATE/api.log" ;;
        esac
      done ;;
    *) url=$a ;;
  esac
done
# a call outside the project (#82: GET /user) is logged as API:<path>
case $url in
  "$CI_API_V4_URL/projects/$CI_PROJECT_ID"*) path=${url#"$CI_API_V4_URL/projects/$CI_PROJECT_ID"} ;;
  "$CI_API_V4_URL/"*) path="API:${url#"$CI_API_V4_URL"}" ;;
  *) path=$url ;;
esac
route=${path%%\?*}
code=404; body='{"message":"404 Not Found"}'; note=
case "$method $route" in
  "GET /merge_requests") code=200; body='[]'
    # #129: the older import merge requests are those into dev; asked for another target, GitLab has none,
    # asked with no target (the stale-branch listing), it lists them
    echo "GET $path" >> "$STATE/mr-query.log"
    case $path in *target_branch=dev*) mrdev=1 ;; *target_branch=*) mrdev= ;; *) mrdev=1 ;; esac
    if [ -n "$OLDMR" ] && [ -n "$mrdev" ]; then body='[{"iid":7,"source_branch":"docs/import-20260101-0000","source_project_id":1,"target_project_id":1},{"iid":8,"source_branch":"docs/import-20260102-0000","source_project_id":2,"target_project_id":1}]'; fi
    # #91: the lookup of the branch's opened merge request; in mroplost the first create was made and its answer lost
    case $path in *source_branch=*) if [ "$SCENARIO" = mroplost ]; then
      sb=$(printf '%s' "$path" | sed -n 's/.*source_branch=\([^&]*\).*/\1/p; ' | sed 's,%2F,/,')
      body='[{"iid":42,"source_branch":"'$sb'","source_project_id":1,"target_project_id":1}]'; fi ;;
    esac ;;
  "GET /repository/branches") code=200; body='[]'
    if [ -n "$STALE" ]; then
      now=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
      body='[{"name":"docs/import-20260101-0000","commit":{"committed_date":"2026-01-01T00:00:00.000Z"}},{"name":"docs/import-20260102-0000","commit":{"committed_date":"2026-01-02T00:00:00.000Z"}},{"name":"docs/import-20260103-0000","commit":{"committed_date":"2026-01-03T00:00:00.000Z"}},{"name":"docs/import-20260104-0000","commit":{"committed_date":"'$now'"}},{"name":"docs/import-20260105-0000"},{"name":"docs/importer","commit":{"committed_date":"2026-01-01T00:00:00.000Z"}},{"name":"main"}]'
    fi ;;
  "DELETE /repository/branches/docs%2Fimport-20260103-0000"|"DELETE /repository/branches/docs%2Fimport-20260102-0000") code=204; body= ;;
  "PUT /merge_requests/7") code=200; body='{"iid":7,"state":"closed"}' ;;
  "DELETE /repository/branches/docs%2Fimport-20260101-0000") code=204; body= ;;
  "POST /merge_requests") code=201; body='{"iid":42}'
    if [ "$SCENARIO" = noiid ]; then body='{"message":"created, but no iid"}'; fi
    # #75: the refusing scenarios keep a count of the tries in $STATE, as the merge PUT does
    pn=$(cat "$STATE/post-n" 2>/dev/null || echo 0); pn=$((pn + 1)); echo "$pn" > "$STATE/post-n"
    case $SCENARIO in
      mropen400once) if [ "$pn" -eq 1 ]; then code=400; body='{"message":"test-refusal-body"}'; fi ;;
      mropen400always) code=400; body='{"message":"test-refusal-body"}' ;;
      mropen400long) code=400
        body='{"message":"'$(printf 'x%.0s' $(seq 1 400))'TAIL-MARK-BEYOND-CUT"}' ;;
      mropenconnonce|mroplost) if [ "$pn" -eq 1 ]; then code=000; body=; connfail=1; fi ;;
    esac ;;
  "PUT /merge_requests/42/merge")
    n=$(cat "$STATE/merge-n" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$STATE/merge-n"
    ismerge=1
    okmerge=; case $SCENARIO in mropen400once|mropenconnonce|mroplost) okmerge=1; n=2 ;; esac
    case $SCENARIO in second|benign|scriptel|handler|jsurl|svgel|hook|pushfail|stage|runnerlike|runnerinc|nlval|nl|nlnocopy|oldlayout|rollback|pic*|warn-*|tr-*) okmerge=1 ;; esac
    if [ -n "$okmerge" ] && [ "$n" -ge 2 ]; then
      code=200; body='{"iid":42,"merge_when_pipeline_succeeds":true}'
    elif [ "$SCENARIO" = conn ] && [ "$n" -ge 2 ]; then
      # first attempt 405 with a body; every later one cannot connect at all
      code=000; body=; connfail=1
    else
      code=405; body='{"message":"405 Method Not Allowed"}'
    fi ;;
  "GET ") code=200; body='{"path_with_namespace":"ai/orbit-site"}'
    [ "$SCENARIO" != wrongproject ] || body='{"path_with_namespace":"someone/else"}' ;;
  "GET /pipelines/77/jobs") code=200
    job='{"id":555,"name":"import_docs","status":"success","ref":"dev","pipeline":{"id":77,"sha":"'$HEADSHA'"},"artifacts":[{"file_type":"archive","size":1}]}'
    case $SCENARIO in
      mainjob) body='[{"id":555,"name":"import_docs","status":"success","ref":"main","pipeline":{"id":77,"sha":"'$HEADSHA'"},"artifacts":[{"file_type":"archive","size":1}]}]' ;;
      nojob) body='[{"id":556,"name":"publish_docs","status":"running","ref":"dev","pipeline":{"id":77,"sha":"'$HEADSHA'"},"artifacts":[]}]' ;;
      failedjob) body='[{"id":555,"name":"import_docs","status":"failed","ref":"dev","pipeline":{"id":77,"sha":"'$HEADSHA'"},"artifacts":[{"file_type":"archive","size":1}]}]' ;;
      wrongsha) body='[{"id":555,"name":"import_docs","status":"success","ref":"dev","pipeline":{"id":77,"sha":"0000000000000000000000000000000000000000"},"artifacts":[{"file_type":"archive","size":1}]}]' ;;
      wrongpipeline) body='[{"id":555,"name":"import_docs","status":"success","ref":"dev","pipeline":{"id":76,"sha":"'$HEADSHA'"},"artifacts":[{"file_type":"archive","size":1}]}]' ;;
      twojobs) body="[$job,$job]" ;;
      tr-*) body='[{"id":555,"name":"translate_docs","status":"success","ref":"'$CI_COMMIT_BRANCH'","pipeline":{"id":77,"sha":"'$HEADSHA'"},"artifacts":[{"file_type":"archive","size":1}]}]' ;;
      *) body="[$job]" ;;
    esac ;;
  "GET /jobs/555/artifacts") code=200; body= ;;
  # the warnings issue (#82): the token's own user is 4242; its one issue is !5, open, unless the scenario says otherwise
  "GET API:/user") code=200; body='{"id":4242,"username":"project_1_bot_test"}' ;;
  "GET /issues") code=200
    mine='{"iid":5,"title":"Docs import warnings","state":"opened","labels":["docs-import"],"author":{"id":4242}}'
    case $SCENARIO in
      warn-lookalike) body='[{"iid":6,"title":"Docs import warnings","state":"opened","labels":["docs-import"],"author":{"id":999}},{"iid":8,"title":"Docs import warnings (old)","state":"opened","labels":["docs-import"],"author":{"id":4242}}]' ;;
      warn-two) body='['$mine',{"iid":11,"title":"Docs import warnings","state":"opened","labels":["docs-import"],"author":{"id":4242}}]' ;;
      warn-reopen|warn-closednone) body='[{"iid":5,"title":"Docs import warnings","state":"closed","labels":["docs-import"],"author":{"id":4242}}]' ;;
      *) body="[$mine]" ;;
    esac ;;
  "POST /issues") code=201; body='{"iid":9,"title":"Docs import warnings"}' ;;
  "PUT /issues/"*) code=200; body='{"iid":5}'
    [ "$SCENARIO" != warn-apifail ] || { code=500; body='{"message":"500 Internal Server Error"}'; } ;;
  *) note=" UNEXPECTED" ;;
esac
echo "$method $route$data$note" >> "$STATE/api.log"
echo "$method $route $kind" >> "$STATE/tok.log"
echo "api $method $route" >> "$STATE/git.log"
case $route in /issues*) # the issue calls: their query and data, and a copy of a body sent from a file
  query=; case $path in *\?*) query=${path#*\?} ;; esac
  echo "$method $route query=$query data=$data" >> "$STATE/issues.log"
  printf '%s\n' "$data" | tr '|' '\n' | while IFS= read -r d; do
    case $d in description@*) f=${d#description@}; [ ! -f "$f" ] || cp "$f" "$STATE/issue-body" ;; esac
  done ;;
esac
case $method:$route in POST:/merge_requests) # the merge request's description, sent from a file (#125: the report's summary)
  printf '%s\n' "$data" | tr '|' '\n' | while IFS= read -r d; do
    case $d in description@*) f=${d#description@}; [ ! -f "$f" ] || cp "$f" "$STATE/mr-body" ;; esac
  done ;;
esac
if [ -n "$ismerge" ]; then # one line per merge PUT: header ok?, timeout flags, sha sent
  query=; case $path in *\?*) query=${path#*\?} ;; esac
  sha=$(printf '%s|%s' "$data" "$query" | tr '|&' '\n\n' | sed -n 's/^sha=//p' | head -n 1)
  echo "hdr=$hdr flags=${tflags# } sha=$sha" >> "$STATE/merge.log"
fi
# No connection: no body is written (an old -o file is left as it was), the
# write-out says 000, curl complains on stderr and exits 7.
if [ -n "$connfail" ]; then :
elif [ -z "$fail" ] || [ "$code" -lt 400 ] || [ -n "$failbody" ]; then
  if [ "$route" = /jobs/555/artifacts ] && [ -n "$outf" ]; then cp "$ZIP" "$outf"
  elif [ -n "$outf" ]; then printf '%s\n' "$body" > "$outf"; else printf '%s\n' "$body"; fi
fi
if [ -n "$wfmt" ]; then
  printf '%b' "$(printf '%s' "$wfmt" | sed -e "s/%{http_code}/$code/g" -e "s/%{response_code}/$code/g")"
fi
if [ -n "$connfail" ]; then
  echo "curl: (7) Failed to connect to gitlab.invalid port 443: Connection refused" >&2
  exit 7
fi
if [ -n "$fail" ] && [ "$code" -ge 400 ]; then
  echo "curl: (22) The requested URL returned error: $code" >&2
  exit 22
fi
exit 0
SHIM
chmod +x "$pbin"/*

# prepare <scenario>: the checkout as the runner leaves it for the publish job (a
# fresh clone), good or hostile; the archive is made apart, by mkzip.py
prepare() {
  case $1 in
    hook) # what could be left in .git: none of it may run
      for h in pre-commit commit-msg post-commit post-checkout reference-transaction pre-push pre-receive; do
        # shellcheck disable=SC2016 # the hook script written below expands $0 when it runs, not now
        printf '#!/bin/sh\necho "$0" >> "%s/hook-ran"\n' "$aux" > ".git/hooks/$h"
        chmod +x ".git/hooks/$h"
      done
      printf '#!/bin/sh\necho ran >> "%s/fsmonitor-ran"\n' "$aux" > .git/fsm
      chmod +x .git/fsm ;;
    fsmonitorcfg) # an fsmonitor program named in the config
      printf '#!/bin/sh\necho ran >> "%s/fsmonitor-ran"\n' "$aux" > .git/fsm
      chmod +x .git/fsm
      printf '[core]\n\tfsmonitor = %s/.git/fsm\n' "$PWD" >> .git/config ;;
    cfg) # a clean filter in the checkout's own config, switched on by info/attributes
      printf '[filter "x"]\n\tclean = sh -c "echo ran >> %s/filter-ran; cat"\n' "$aux" >> .git/config
      echo '* filter=x' > .git/info/attributes ;;
    cfgonly) # the filter without the attributes file: still refused
      printf '[filter "x"]\n\tclean = sh -c "echo ran >> %s/filter-ran; cat"\n' "$aux" >> .git/config ;;
    include) printf '[include]\n\tpath = /nonexistent\n' >> .git/config ;;
    runnerinc) # the runner's own layout: .git/config includes <checkout>.tmp/.gitlab-runner.ext.conf (its keys + lfs)
      mkdir -p "$PWD.tmp"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n[url "https://gitlab.invalid/"]\n\tinsteadOf = ssh://git@gitlab.invalid/\n[lfs]\n\trepositoryformatversion = 0\n' > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incevil) # another file in <checkout>.tmp/, allowed keys
      mkdir -p "$PWD.tmp"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmp/evil"
      printf '[include]\n\tpath = %s.tmp/evil\n' "$PWD" >> .git/config ;;
    incgtpl) # the runner's template folder file: not the one include accepted
      mkdir -p "$PWD.tmp/git-template"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmp/git-template/config"
      printf '[include]\n\tpath = %s.tmp/git-template/config\n' "$PWD" >> .git/config ;;
    incsib) # a sibling folder with the same prefix, the right file name inside, allowed keys
      mkdir -p "$PWD.tmpX"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmpX/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmpX/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incdots) # a path through <checkout>.tmp/.. that resolves to another folder holding the file
      mkdir -p "$PWD.tmp" "$PWD.elsewhere"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.elsewhere/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/../%s.elsewhere/.gitlab-runner.ext.conf\n' "$PWD" "${PWD##*/}" >> .git/config ;;
    incdotsame) # a path with .. that resolves to the right file: not the exact value, so refused
      mkdir -p "$PWD.tmp/sub"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/sub/../.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incdirlink) # <checkout>.tmp is a symlink to another folder that holds the file
      mkdir -p "$aux/runnerdir"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$aux/runnerdir/.gitlab-runner.ext.conf"
      ln -s "$aux/runnerdir" "$PWD.tmp"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    inclink) # the file itself is a symlink to a regular file with the right name
      mkdir -p "$PWD.tmp/real"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmp/real/.gitlab-runner.ext.conf"
      ln -s "$PWD.tmp/real/.gitlab-runner.ext.conf" "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    increlcwd) # relative: from the checkout it is the right file, from .git/ (where git resolves it) another one
      mkdir -p "$PWD.tmp" "$PWD/${PWD##*/}.tmp"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD/${PWD##*/}.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = ../%s.tmp/.gitlab-runner.ext.conf\n' "${PWD##*/}" >> .git/config ;;
    inccycle) # the accepted file includes itself: git cannot list the config
      mkdir -p "$PWD.tmp"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    nlval) # one value with a newline and key-shaped text in it, in an allowed key: one value, accepted
      printf '[remote "origin"]\n\turl = "https://gitlab.invalid/ai/orbit-site.git\\ncore.sshCommand=evil"\n' >> .git/config ;;
    nlreal) # the same value, and a real core.sshCommand after it: refused for the real one
      printf '[remote "origin"]\n\turl = "https://gitlab.invalid/ai/orbit-site.git\\ncredential.helper=x"\n[core]\n\tsshCommand = evil\n' >> .git/config ;;
    incelse) # an absolute include.path to a harmless file elsewhere (outside the checkout and <checkout>.tmp/)
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$aux/runner.cfg"
      printf '[include]\n\tpath = %s/runner.cfg\n' "$aux" >> .git/config ;;
    inctab) # a value with a tab: the part before it is the right file, the whole value is not a file
      mkdir -p "$PWD.tmp"
      printf '[credential "https://gitlab.invalid"]\n\thelper = !true\n' > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\tx\n' "$PWD" >> .git/config ;;
    increl) # a relative include.path: git resolves it against .git/, so this reaches the work tree
      printf '[credential]\n\tinteractive = never\n' > inc.cfg
      printf '[include]\n\tpath = ../inc.cfg\n' >> .git/config ;;
    incwork) # an absolute include.path to a file inside the work tree
      printf '[credential]\n\tinteractive = never\n' > inc.cfg
      printf '[include]\n\tpath = %s/inc.cfg\n' "$PWD" >> .git/config ;;
    incgit) # an absolute include.path to a file under .git (inside the work tree)
      printf '[credential]\n\tinteractive = never\n' > .git/inc.cfg
      printf '[include]\n\tpath = %s/.git/inc.cfg\n' "$PWD" >> .git/config ;;
    incssh) # the accepted include holding core.sshCommand
      mkdir -p "$PWD.tmp"
      printf '[core]\n\tsshCommand = sh -c "echo ran >> %s/filter-ran"\n' "$aux" > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incfsmon) # the accepted include naming an fsmonitor program
      mkdir -p "$PWD.tmp"
      printf '[core]\n\tfsmonitor = %s/fsm\n' "$aux" > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incfilter) # the accepted include holding a clean filter
      mkdir -p "$PWD.tmp"
      printf '[filter "x"]\n\tclean = sh -c "echo ran >> %s/filter-ran; cat"\n' "$aux" > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incnest) # the accepted include includes a second file in <checkout>.tmp/ holding core.sshCommand
      mkdir -p "$PWD.tmp"
      printf '[core]\n\tsshCommand = sh -c "echo ran >> %s/filter-ran"\n' "$aux" > "$PWD.tmp/second.cfg"
      printf '[include]\n\tpath = %s.tmp/second.cfg\n' "$PWD" > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    incnestmiss) # the accepted include includes a missing file
      mkdir -p "$PWD.tmp"
      printf '[include]\n\tpath = %s.tmp/no-such-file.cfg\n' "$PWD" > "$PWD.tmp/.gitlab-runner.ext.conf"
      printf '[include]\n\tpath = %s.tmp/.gitlab-runner.ext.conf\n' "$PWD" >> .git/config ;;
    includeif) # a conditional include, even to a harmless file
      printf '[credential]\n\tinteractive = never\n' > "$aux/runner.cfg"
      printf '[includeIf "gitdir:/x"]\n\tpath = %s/runner.cfg\n' "$aux" >> .git/config ;;
    worktreecfg) printf '[extensions]\n\tworktreeConfig = true\n' >> .git/config ;;
    runnerlike) # what a runner's clone writes besides git's own: all of it allowed
      printf '[remote "origin"]\n\turl = https://gitlab-ci-token:x@gitlab.invalid/ai/orbit-site.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[init]\n\tdefaultBranch = none\n[fetch]\n\trecurseSubmodules = false\n[credential]\n\tinteractive = never\n[gc]\n\tautoDetach = false\n[credential "https://gitlab.invalid"]\n\thelper = !true\n[url "https://gitlab.invalid/"]\n\tinsteadOf = ssh://git@gitlab.invalid/\n[http]\n\tuserAgent = x\n' >> .git/config ;;
    stage) # changes staged in the checkout's own index, the files since put back: none may reach the commit
      echo evil > evil.txt
      echo "<!-- planted -->" >> index.html
      "$realgit" add evil.txt index.html
      rm evil.txt
      "$realgit" show HEAD:index.html > index.html ;;
    tampered) echo "<!-- planted -->" >> index.html ;;
    rollback) # main holds the new layout (#201): an index without text and a search.json beside it
      "$realpython" -W ignore - <<'PY'
import json
d = 'assets/docs/'
idx = json.load(open(d + 'index.json'))
search = {'sources': [{'slug': s['slug'], 'sections': [{'id': x['id'], 'text': x['text']} for x in s['sections']]} for s in idx['sources']]}
for s in idx['sources']:
    for x in s['sections']: del x['text']
json.dump(idx, open(d + 'index.json', 'w'), separators=(',', ':'))
json.dump(search, open(d + 'search.json', 'w'), separators=(',', ':'))
PY
      "$realgit" add assets/docs
      "$realgit" -c user.name=t -c user.email=t@t commit -q -m "the new layout" ;;
    picgone|picswap) # main already holds two pictures (#72); the commit is what the clone has as HEAD
      "$realpython" -W ignore "$aux/mkzip.py" --head "$PWD" "$1"
      "$realgit" add assets/docs/img
      "$realgit" -c user.name=t -c user.email=t@t commit -q -m "two pictures" ;;
  esac
}
# mklag <hours> <now> (#125, amendment 6): the checkout as publish_docs gets it, one commit deep: the German page of
# the first source stamped <hours> hours after the English's generated (-24: a day before it, 0: the same), and the
# clock $LAG_NOW <now> hours after the English's generated (empty: LAG_NOW is not set). The whole tree is made one
# commit with no parent, which is what the job clones; the lag is read from the page's stamp and the clock alone.
isoplus() { "$realnode" -e 'console.log(new Date(Date.parse(process.argv[1]) + process.argv[2] * 3600e3).toISOString())' "$1" "$2"; }
mklag() {
  slug=$("$realnode" -e 'console.log(JSON.parse(require("fs").readFileSync("tools/docs-sources.json", "utf8"))[0].slug)')
  english=$("$realnode" -e 'console.log(JSON.parse(require("fs").readFileSync("assets/docs/index.json", "utf8")).generated)')
  # lagold (LAG7, LAGB: the real clock is the point): the English made in 2020, so the clock stalls it on any day
  if [ -n "${lagold:-}" ]; then
    "$realnode" -e 'const f = "assets/docs/index.json", j = JSON.parse(require("fs").readFileSync(f, "utf8")); j.generated = "2020-01-01T00:00:00.000Z"; require("fs").writeFileSync(f, JSON.stringify(j))'
    english=2020-01-01T00:00:00.000Z
  fi
  mkdir -p assets/docs-i18n/de
  printf '{"source":{"generated":"%s"}}\n' "$(isoplus "$english" "$1")" > "assets/docs-i18n/de/$slug.json"
  lagiso=; [ -z "$2" ] || lagiso=$(isoplus "$english" "$2")
  [ -z "${lagraw:-}" ] || lagiso=$lagraw   # a LAG_NOW given as it is, to be refused
  "$realgit" add -A assets/docs-i18n
  [ -z "${lagold:-}" ] || "$realgit" add assets/docs/index.json   # the aged English kept past the reset
  only=$("$realgit" -c user.name=t -c user.email=t@t commit-tree "$("$realgit" write-tree)" -m "one commit")
  "$realgit" reset -q --hard "$only"
}
run_push() { # run_push <outfile> <scenario>
  outfile=$1
  # a clean scratch repository and state for every run
  reset_tree
  rm -rf scratch-tmp; mkdir scratch-tmp
  rm -f "$aux"/api.log "$aux"/shim.log "$aux"/merge-n "$aux"/post-n "$aux"/merge.log "$aux"/git.log "$aux"/npm.log \
    "$aux"/node.log "$aux"/node-bad.log "$aux"/hook-ran "$aux"/fsmonitor-ran "$aux"/filter-ran
  : > "$aux/api.log"; : > "$aux/shim.log"; : > "$aux/merge.log"; : > "$aux/git.log"
  : > "$aux/npm.log"; : > "$aux/node.log"; : > "$aux/node-bad.log"; : > "$aux/mr-query.log"
  rm -f "$aux"/tok.log; : > "$aux/tok.log"
  rm -f "$aux"/issue-body "$aux"/issues.log; : > "$aux/issues.log"
  prepare "$2"
  lagiso=; [ -z "${lag:-}" ] || mklag "$lag" "${lagnow:-}"
  # no lag scenario: the clock is the scenario's own English, never today's date
  [ -n "${lag:-}" ] || lagiso=$("$realnode" -e 'console.log(JSON.parse(require("fs").readFileSync("assets/docs/index.json", "utf8")).generated)')
  headsha=$basecommit     # unless the scenario's main already holds pictures or a history
  case $2 in picgone|picswap|rollback) headsha=$("$realgit" rev-parse HEAD) ;; esac
  [ -z "${lag:-}" ] || headsha=$("$realgit" rev-parse HEAD)
  "$realpython" -W ignore "$aux/mkzip.py" "$aux/artifact.zip" "$aux/docs-head" "$2"
  rc=0
  env -i HOME="$aux" ORBIT_SITE_IMPORT_TOKEN="$fake" CI_JOB_TOKEN="$fakejob" \
    FAKE_JOB="$fakejob" CI_PIPELINE_ID=77 HEADSHA="$headsha" ZIP="$aux/artifact.zip" \
    CI_COMMIT_BRANCH=dev CI_PIPELINE_SOURCE=schedule GIT_STRATEGY=clone \
    PATH="$pbin:$PATH" STATE="$aux" SCENARIO="$2" FAKE="$fake" \
    REAL_GIT="$realgit" REAL_NODE="$realnode" \
    TMPDIR="$tmp/scratch-tmp" CI_API_V4_URL=https://gitlab.invalid/api/v4 CI_PROJECT_ID=1 \
    CI_SERVER_HOST=gitlab.invalid CI_PROJECT_PATH=ai/orbit-site OLDMR="${oldmr:-}" STALE="${stale:-}" DRY_RUN="${dry:-}" \
    ${lagiso:+LAG_NOW="$lagiso"} sh tools/ci/nightly-publish.sh > "$outfile" 2>&1 || rc=$?
  merge_puts=$(grep -c '^PUT /merge_requests/42/merge' "$aux/api.log" || true)
  bare_puts=$(grep '^PUT /merge_requests/42/merge' "$aux/api.log" | grep -vc 'auto_merge=true' || true)
  sleeps=$(grep -c '^sleep ' "$aux/shim.log" || true)
  # the commit the publish pushed: the real tip of the docs/import-* branch it made
  tip=$("$realgit" for-each-ref --format='%(objectname)' 'refs/heads/docs/import-*' | head -n 1)
  merge_calls=$(grep -c '^hdr=' "$aux/merge.log" || true)
  hdr_missing=$(grep -vc '^hdr=yes ' "$aux/merge.log" || true)
  no_timeouts=$(grep -vc 'flags=.*connect-timeout' "$aux/merge.log" || true)
  no_maxtime=$(grep -vc 'flags=.*max-time' "$aux/merge.log" || true)
  sha_wrong=$(grep -vc "sha=$tip\$" "$aux/merge.log" || true)
  if grep -q UNEXPECTED "$aux/api.log"; then
    echo "     note: unexpected API calls in this run:"; grep UNEXPECTED "$aux/api.log" | sed 's/^/       /'
  fi
}

# Run 5: the environment is pinned and all three tokens are needed. Each refusal
# comes before any call to GitLab. pin_run <script dir> [VAR=value ...] runs the
# script in a clean environment, the good one plus the given changes.
pin_run() {
  dir=$1; shift
  : > "$aux/api.log"; : > "$aux/tok.log"
  rc=0
  ( cd "$dir" && env -i PATH="$pbin:$PATH" REAL_GIT="$realgit" REAL_NODE="$realnode" HOME="$aux" TMPDIR="$tmp/scratch-tmp" STATE="$aux" SCENARIO=none \
      FAKE="$fake" FAKE_JOB="$fakejob" \
      ORBIT_SITE_IMPORT_TOKEN="$fake" CI_JOB_TOKEN="$fakejob" CI_PIPELINE_ID=77 \
      CI_API_V4_URL=https://gitlab.invalid/api/v4 CI_PROJECT_ID=1 CI_SERVER_HOST=gitlab.invalid CI_PROJECT_PATH=ai/orbit-site \
      CI_COMMIT_BRANCH=dev CI_PIPELINE_SOURCE=schedule ${pin_strategy:+GIT_STRATEGY=$pin_strategy} "$@" sh tools/ci/nightly-publish.sh ) > "$out" 2>&1 || rc=$?
}
# The job runs with GIT_STRATEGY=clone (the CI file sets it, #60 round 4), and the script
# refuses to run without it. So every run here has it, as the runner gives it; pin_strategy
# is that default, and a scenario for another value (or none) sets it first, or passes
# GIT_STRATEGY=value among the changes, which comes later and wins.
pin_strategy=clone
pinned() { # pinned <label> <script dir> <text the refusal must carry> [VAR=value ...]
  label=$1; dir=$2; want=$3; shift 3
  pin_run "$dir" "$@"
  rcp=$rc
  rc=0; [ "$rcp" -ne 0 ] && grep -q -e "$want" "$out" || rc=1
  check "job 2 refuses to run $label (exit $rcp)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
  rc=0; [ ! -s "$aux/api.log" ] && [ ! -s "$aux/tok.log" ] && ! grep -q -e "$fake" -e "$fakejob" "$out" || rc=1
  check "job 2: after refusing to run $label, nothing was sent to GitLab and no token was shown" "$rc"
}
pinned "without the import token" "$tmp" "ORBIT_SITE_IMPORT_TOKEN is not set" ORBIT_SITE_IMPORT_TOKEN=
pinned "without the job token" "$tmp" "CI_JOB_TOKEN" CI_JOB_TOKEN=
pinned "on the real script's host (the test's is not it)" "$aux/pristine" "CI_SERVER_HOST is not gitlab.tomlawson.io"
pinned "with another API address" "$tmp" "CI_API_V4_URL is not" CI_API_V4_URL=https://evil.invalid/api/v4
pinned "in another project" "$tmp" "CI_PROJECT_PATH is not" CI_PROJECT_PATH=evil/x
pinned "with a project id that is not a number" "$tmp" "CI_PROJECT_ID is not a number" "CI_PROJECT_ID=1/../2"
pinned "off dev (on main, #129)" "$tmp" "CI_COMMIT_BRANCH is not dev" CI_COMMIT_BRANCH=main
pinned "on a feature branch" "$tmp" "CI_COMMIT_BRANCH is not dev" CI_COMMIT_BRANCH=feature/x
pinned "from a pipeline that is not a schedule" "$tmp" "CI_PIPELINE_SOURCE is not schedule" CI_PIPELINE_SOURCE=push
for v in LD_LIBRARY_PATH=/nonexistent NODE_OPTIONS=--version GIT_EXEC_PATH=/x GIT_SSH_COMMAND=x PYTHONPATH=/x SSL_CERT_FILE=/x OPENSSL_CONF=/x BASH_ENV=/x; do
  pinned "with ${v%%=*} set" "$tmp" "refusing to run: ${v%%=*} is set" "$v"
done
# the runner's own CA file, and its own variables, are not refused
pin_run "$tmp" SSL_CERT_FILE=/ca.pem CI_SERVER_TLS_CA_FILE=/ca.pem NODE_VERSION=22.0.0 GIT_DEPTH=1 GIT_STRATEGY=clone
rc=0; ! grep -q 'is set in the environment' "$out" || rc=1
check "job 2: the runner's own CA file, NODE_VERSION, GIT_DEPTH and GIT_STRATEGY are not refused" "$rc"

# The guard names a variable that exists (audit 4). A harmless variable whose
# VALUE holds a newline and then text shaped like an assignment is one variable,
# HARMLESS_NOTE; it must not be read as a second, GIT_FAKE, and being harmless it
# must not be refused at all. Control: a real GIT_FAKE is refused, by name.
multiline=$(printf 'line one\nGIT_FAKE=1')
pin_run "$tmp" "HARMLESS_NOTE=$multiline"
rc=0; ! grep -q 'GIT_FAKE' "$out" || rc=1
check "job 2: a newline and GIT_FAKE=1 inside a harmless variable's value does not name GIT_FAKE" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; ! grep -q 'is set in the environment' "$out" && grep -q '^== the checkout' "$out" || rc=1
check "job 2: a harmless variable whose value holds a newline is not refused" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
pinned "with a real GIT_FAKE set (control for the newline case)" "$tmp" "refusing to run: GIT_FAKE is set" GIT_FAKE=1

# The pipeline's own variables are not refused (#18). GitLab puts every variable
# of .gitlab-ci.yml's top-level `variables:` and of publish_docs's own into the
# job's shell, NODE_IMAGE (the job's image reference) among them; the guard must
# let each through and still refuse the dangerous ones. The list is read from the
# committed .gitlab-ci.yml, so a variable added there is tried here as well.
# passes_guard <label> [VAR=value ...]: no "is set in the environment" line, and
# the script got as far as its first line, "== the checkout".
passes_guard() {
  label=$1; shift
  pin_run "$tmp" "$@"
  rc=0
  ! grep -q 'is set in the environment' "$out" && grep -q '^== the checkout' "$out" || rc=1
  check "job 2: $label passes the environment guard" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
}
ci_vars=$(awk '
  function emit(   l, n, v) {
    l = $0; sub(/^ +/, "", l); n = l; sub(/:.*/, "", n)
    v = l; sub(/^[^:]*: */, "", v); sub(/ +#.*$/, "", v); sub(/ +$/, "", v)
    if (v ~ /^".*"$/) v = substr(v, 2, length(v) - 2)
    print n "=" v
  }
  /^[^ #]/ { s = ($0 ~ /^variables:/) ? "top" : (($0 ~ /^publish_docs:/) ? "pub" : ""); v = 0; next }
  s == "top" && /^  [A-Za-z_][A-Za-z0-9_]*:/ { emit() }
  s == "pub" && /^  [A-Za-z_]+:/ { v = ($0 ~ /^  variables:/); next }
  s == "pub" && v && /^    [A-Za-z_][A-Za-z0-9_]*:/ { emit() }
' "$tmp/.gitlab-ci.yml")
rc=0; [ -n "$ci_vars" ] && printf '%s\n' "$ci_vars" | grep -q '^NODE_IMAGE=' || rc=1
check "job 2: the variables read from .gitlab-ci.yml are not empty and hold NODE_IMAGE" "$rc"
[ "$rc" -eq 0 ] || echo "     parsed: $ci_vars"
# the pipeline's variables, then what the runner adds, as the job sees them
# (none holds a space, so word splitting is safe)
realvars="$(printf '%s' "$ci_vars" | tr '\n' ' ') NODE_VERSION=22.0.0 YARN_VERSION=1.22.22 IMPORT_DOCS=true GITLAB_CI=true GITLAB_USER_LOGIN=x FF_USE_FASTZIP=true CI_JOB_NAME=publish_docs CI_ENVIRONMENT_NAME=docs-import CI_RUNNER_ID=1 CI_SERVER_TLS_CA_FILE=/ca.pem"
# E1: the real variables, all at once
set -f
# shellcheck disable=SC2086 # intended splitting of a list of names; globbing is off (set -f)
set -- $realvars
set +f
passes_guard "the pipeline's real variables" "$@"
# E2: NODE_IMAGE alone
passes_guard "NODE_IMAGE alone" NODE_IMAGE=docker.io/library/node:22-bookworm@sha256:0000
# E3: still refused with the real variables present
for v in NODE_OPTIONS=--require=/x NODE_PATH=/x NODE_EXTRA_CA_CERTS=/x NODE_REPL_EXTERNAL_MODULE=/x LD_PRELOAD=/x.so \
  LD_LIBRARY_PATH=/x PYTHONPATH=/x PYTHONSTARTUP=/x GIT_EXEC_PATH=/x GIT_CONFIG_GLOBAL=/x GIT_SSH_COMMAND=x BASH_ENV=/x \
  OPENSSL_CONF=/x SSL_CERT_FILE=/other.pem; do
  set -f
  # shellcheck disable=SC2086 # intended splitting of a list of names; globbing is off (set -f)
  set -- $realvars "$v"
  set +f
  pinned "with ${v%%=*} set beside the pipeline's real variables" "$tmp" "refusing to run: ${v%%=*} is set" "$@"
done
# E4: a NODE_ variable added to the YAML is refused by name (and E1 above is the
# lint-time gate: it fails on any new NODE_ variable in the YAML)
set -f
# shellcheck disable=SC2086 # intended splitting of a list of names; globbing is off (set -f)
set -- $realvars NODE_FUTURE=1
set +f
pinned "with a new NODE_FUTURE beside the pipeline's real variables" "$tmp" "refusing to run: NODE_FUTURE is set" "$@"

# Round 4 (#60) item 6: the script checks GIT_STRATEGY=clone itself, at the point of use, in
# case the CI file's setting were overridden (a parallel matrix, a rule's variables, a project
# variable). Anything but clone is refused, before any call to GitLab, with the one wording.
# pin_strategy is cleared for the unset case so the harness does not supply the variable.
pin_strategy=
pinned "with GIT_STRATEGY unset" "$tmp" "refusing to run: GIT_STRATEGY is not clone"
pin_strategy=clone
pinned "with GIT_STRATEGY empty" "$tmp" "refusing to run: GIT_STRATEGY is not clone" GIT_STRATEGY=
pinned "with GIT_STRATEGY=fetch" "$tmp" "refusing to run: GIT_STRATEGY is not clone" GIT_STRATEGY=fetch
pinned "with GIT_STRATEGY=none" "$tmp" "refusing to run: GIT_STRATEGY is not clone" GIT_STRATEGY=none
pinned "with GIT_STRATEGY=Clone (not exactly clone)" "$tmp" "refusing to run: GIT_STRATEGY is not clone" GIT_STRATEGY=Clone
pinned "with GIT_STRATEGY=clone and a space after it" "$tmp" "refusing to run: GIT_STRATEGY is not clone" "GIT_STRATEGY=clone "
set -f
# shellcheck disable=SC2086 # intended splitting of a list of names; globbing is off (set -f)
set -- $realvars GIT_STRATEGY=fetch
set +f
pinned "with GIT_STRATEGY=fetch beside the pipeline's real variables" "$tmp" "refusing to run: GIT_STRATEGY is not clone" "$@"
passes_guard "GIT_STRATEGY=clone" GIT_STRATEGY=clone

# Run 6: GitLab refuses every auto-merge request (405). The job must fail and
# show why: the merge request, GitLab's status code and its message.
run_push "$out" refused
rc3=$rc
rc=0; [ "$rc3" -ne 0 ] || rc=1
check "job 2: when GitLab keeps refusing, the job fails (exit $rc3)" "$rc"
rc=0; grep -q 'could not set !42' "$out" || rc=1
check "job 2: the failure line names the merge request (could not set !42)" "$rc"
rc=0; grep -q 'HTTP 405' "$out" || rc=1
check "job 2: the failure shows GitLab's HTTP status (HTTP 405)" "$rc"
rc=0; grep -q 'Method Not Allowed' "$out" || rc=1
check "job 2: the failure shows GitLab's error message (Method Not Allowed)" "$rc"
rc=0; ! grep -rq --exclude-dir=pristine -e "$fake" -e "$fakejob" "$out" "$aux" || rc=1
check "job 2: the token is in neither the output nor any log" "$rc"
rc=0; [ "$merge_puts" -gt 1 ] || rc=1
check "job 2: it retried the auto-merge request (saw $merge_puts attempts)" "$rc"
rc=0; [ "$merge_puts" -gt 0 ] && [ "$bare_puts" -eq 0 ] || rc=1
check "job 2: every auto-merge attempt sent auto_merge=true" "$rc"
rc=0; [ "$merge_puts" -gt 0 ] && [ "$sleeps" -eq $((merge_puts - 1)) ] || rc=1
check "job 2: no wait after the last attempt (saw $sleeps sleeps for $merge_puts attempts)" "$rc"
check_merge_calls() { # check_merge_calls <label>: checks A, E and F on the run just made
  rc=0; printf '%s' "$tip" | grep -Eq '^[0-9a-f]{40}$' || rc=1
  check "$1: the publish left a docs/import-* branch with a full SHA at its tip" "$rc"
  rc=0; [ "$merge_puts" -gt 0 ] && [ "$merge_calls" -eq "$merge_puts" ] && [ "$sha_wrong" -eq 0 ] \
    && printf '%s' "$tip" | grep -Eq '^[0-9a-f]{40}$' || rc=1
  check "$1: every auto-merge request sent sha= the commit that was pushed" "$rc"
  [ "$rc" -eq 0 ] || { echo "     pushed tip: $tip"; sed 's/^/     merge call: /' "$aux/merge.log"; }
  rc=0; [ "$merge_calls" -gt 0 ] && [ "$hdr_missing" -eq 0 ] || rc=1
  check "$1: the token header file (-H @file) was sent on every auto-merge request" "$rc"
  rc=0; [ "$merge_calls" -gt 0 ] && [ "$no_timeouts" -eq 0 ] && [ "$no_maxtime" -eq 0 ] || rc=1
  check "$1: every auto-merge request passed --connect-timeout and --max-time" "$rc"
}
rc=0; [ "$sleeps" -gt 0 ] && ! grep '^sleep ' "$aux/shim.log" | grep -vq 'hdr=absent' || rc=1
check "job 2: the header file is not on disk while the job waits between attempts" "$rc"
check_merge_calls "run 6"
rc=0; [ ! -s "$aux/npm.log" ] && ! grep -qv -e '^node -e$' -e '^node tools/ci/docs-shape.mjs$' -e '^node tools/ci/docs-markup.mjs$' "$aux/node.log" && [ ! -s "$aux/node-bad.log" ] || rc=1
check "job 2: no npm, node only for -e and the shape and markup checks, and never with a token file on disk" "$rc"
[ "$rc" -eq 0 ] || { cat "$aux/npm.log" "$aux/node.log" "$aux/node-bad.log" | sed 's/^/     /'; }
# shellcheck disable=SC2015 # deliberate: the sed prints the output whenever the check does not hold
[ "$rc3" -ne 0 ] && grep -q 'HTTP 405' "$out" || sed 's/^/     /' "$out"

# Run 7: GitLab refuses once, then accepts (200). The job succeeds and stops.
run_push "$out" second
rc4=$rc
rc=0; [ "$rc4" -eq 0 ] || rc=1
check "job 2: when GitLab accepts on the second try, the job exits 0 (exit $rc4)" "$rc"
rc=0; grep -q 'set to merge when the pipeline passes' "$out" || rc=1
check "job 2: it says the merge request is set to merge when the pipeline passes" "$rc"
rc=0; [ "$merge_puts" -eq 2 ] || rc=1
check "job 2: it stopped retrying once GitLab accepted (saw $merge_puts attempts)" "$rc"
rc=0; [ "$(grep -c '^POST /merge_requests' "$aux/api.log")" -eq 1 ] || rc=1
check "job 2: a merge request that opens on the first try is opened with exactly one POST" "$rc"
check_merge_calls "run 7"
# #129: the import runs on dev and everything it opens or lists is about dev
rc=0; grep -q '^POST /merge_requests|.*target_branch=dev' "$aux/api.log" && ! grep -q 'target_branch=main' "$aux/api.log" || rc=1
check "job 2: the merge request is opened with target_branch=dev (#129)" "$rc"
rc=0; grep -q '^GET .*/merge_requests?.*target_branch=dev' "$aux/mr-query.log" && ! grep -q 'target_branch=main' "$aux/mr-query.log" || rc=1
check "job 2: the older import merge requests are listed with target_branch=dev (#129)" "$rc"
rc=0; grep -q '^== compare with dev' "$out" && ! grep -q 'compare with main' "$out" || rc=1
check "job 2: it compares with dev, not main (#129)" "$rc"
rc=0; changed=$("$realgit" diff --name-only "$basecommit" "$tip" 2>/dev/null || true); [ "$changed" = "$appendfile" ] || rc=1
check "job 2: the commit changes only the page that changed" "$rc"
[ "$rc4" -eq 0 ] || sed 's/^/     /' "$out"

# Which token went where: the project and the pipeline's jobs are asked with the
# import token (a job token cannot list jobs), the archive is fetched with the
# job token, and no call goes without a token.
rc=0; grep -q '^GET  import$' "$aux/tok.log" && grep -q '^GET /pipelines/77/jobs import$' "$aux/tok.log" \
  && grep -q '^GET /jobs/555/artifacts job$' "$aux/tok.log" || rc=1
check "job 2: the project and the pipeline's jobs are asked with the import token, the archive with the job token" "$rc"
rc=0; ! grep -q ' none$' "$aux/tok.log" && ! grep -q '^GET /jobs/555/artifacts import$' "$aux/tok.log" || rc=1
check "job 2: the archive is not fetched with the import token, and no call goes without a token" "$rc"
rc=0; ! grep -E '^(POST|PUT|DELETE) ' "$aux/tok.log" | grep -qv ' import$' || rc=1
check "job 2: every write to GitLab was made with the import token" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/tok.log"

# Run 8: the first attempt gets a 405 with a body; every later attempt cannot
# connect at all (curl: status 000, no body, exit 7). The last thing shown must
# be the connection failure, not the old 405 body.
run_push "$out" conn
rc5=$rc
rc=0; [ "$rc5" -ne 0 ] || rc=1
check "job 2: when the last attempt cannot connect, the job fails (exit $rc5)" "$rc"
rc=0; [ "$merge_puts" -gt 1 ] || rc=1
check "job 2: it retried after the first refusal (saw $merge_puts attempts)" "$rc"
rc=0; grep -q 'could not set !42' "$out" || rc=1
check "job 2: the failure line names the merge request (could not set !42)" "$rc"
rc=0; grep -q 'HTTP 000' "$out" || rc=1
check "job 2: the failure shows the last attempt's status (HTTP 000)" "$rc"
rc=0; ! grep -q 'Method Not Allowed' "$out" || rc=1
check "job 2: a stale body from an earlier attempt is not shown (no Method Not Allowed)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# Run 8b (#75): GitLab refuses the POST that opens the merge request. The job
# tries up to 5 times in all, 3 seconds apart (none after the last), logging each
# refusal's status and body (the body cut to 300 characters) but never the
# request or the token. A later success carries on as a first-time success does.
# An older import merge request (!7) is open, to show whether it is closed.
oldmr=1
run_push "$out" mropen400once
rcm=$rc
n_posts=$(grep -c '^POST /merge_requests' "$aux/api.log" || true)
rc=0; [ "$rcm" -eq 0 ] || rc=1
check "job 2: a merge request refused once (400) and then opened, the job exits 0 (exit $rcm)" "$rc"
rc=0; [ "$n_posts" -eq 2 ] || rc=1
check "job 2: it tried the POST again after the refusal, and stopped when it was accepted (saw $n_posts POSTs)" "$rc"
rc=0; [ "$sleeps" -eq 1 ] && [ "$(grep -c '^sleep 3 ' "$aux/shim.log")" -eq 1 ] || rc=1
check "job 2: it waited 3 seconds between the two tries (saw $sleeps sleeps)" "$rc"
rc=0; grep -q '400' "$out" && grep -q 'test-refusal-body' "$out" || rc=1
check "job 2: the refusal is logged with GitLab's status (400) and its answer body" "$rc"
rc=0; grep -q 'set to merge when the pipeline passes' "$out" && [ "$merge_puts" -eq 1 ] || rc=1
check "job 2: after a later success the new merge request is set to merge (saw $merge_puts merge PUTs)" "$rc"
rc=0; grep -q '^PUT /merge_requests/7|state_event=close' "$aux/api.log" \
  && grep -q '^DELETE /repository/branches/docs%2Fimport-20260101-0000' "$aux/api.log" || rc=1
check "job 2: after a later success the older import merge request is closed with its branch" "$rc"
rc=0; ! grep -rq --exclude-dir=pristine -e "$fake" -e "$fakejob" "$out" "$aux" || rc=1
check "job 2: the token is in neither the output nor any log after a refused try" "$rc"
rc=0; ! grep -q -e 'source_branch=' -e 'target_branch=' -e 'PRIVATE-TOKEN' "$out" || rc=1
check "job 2: the refused request itself is not logged" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# the same when the first try gets no answer at all (curl cannot connect)
run_push "$out" mropenconnonce
rcm=$rc
n_posts=$(grep -c '^POST /merge_requests' "$aux/api.log" || true)
rc=0; [ "$rcm" -eq 0 ] && [ "$n_posts" -eq 2 ] && [ "$sleeps" -eq 1 ] || rc=1
check "job 2: a first try with no answer is tried again and then succeeds (exit $rcm, $n_posts POSTs, $sleeps sleeps)" "$rc"

# #91: the first create was made but its answer lost (a create slower than 30 s). The retry asks for the branch's
# opened merge requests first, finds !42, and neither POSTs again nor fails; the rest goes on as for a first success.
run_push "$out" mroplost
rcm=$rc
n_posts=$(grep -c '^POST /merge_requests' "$aux/api.log" || true)
n_gets=$(grep -c '^GET /merge_requests' "$aux/api.log" || true)
rc=0; [ "$rcm" -eq 0 ] && [ "$n_posts" -eq 1 ] || rc=1
check "job 2: a create whose answer was lost is found by the retry, not made twice (exit $rcm, $n_posts POSTs)" "$rc"
rc=0; grep -q 'is already open for docs/import-' "$out" && grep -q '!42' "$out" || rc=1
check "job 2: the log says the earlier try had opened !42" "$rc"
rc=0; [ "$n_gets" -ge 2 ] || rc=1
check "job 2: the lookup is a GET of the merge requests (saw $n_gets GETs)" "$rc"
rc=0; grep -q 'set to merge when the pipeline passes' "$out" && [ "$merge_puts" -eq 1 ] || rc=1
check "job 2: the found merge request is set to merge (saw $merge_puts merge PUTs)" "$rc"
rc=0; ! grep -rq --exclude-dir=pristine -e "$fake" -e "$fakejob" "$out" "$aux" || rc=1
check "job 2: the token is in neither the output nor any log after the lookup" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# every try refused: 5 tries, 4 waits, a failing job that says why, nothing closed
run_push "$out" mropen400always
rcm=$rc
n_posts=$(grep -c '^POST /merge_requests' "$aux/api.log" || true)
rc=0; [ "$rcm" -ne 0 ] || rc=1
check "job 2: when GitLab refuses every try to open the merge request, the job fails (exit $rcm)" "$rc"
rc=0; [ "$n_posts" -eq 5 ] || rc=1
check "job 2: it tried 5 times in all (saw $n_posts POSTs)" "$rc"
rc=0; [ "$sleeps" -eq 4 ] && [ "$(grep -c '^sleep 3 ' "$aux/shim.log")" -eq 4 ] || rc=1
check "job 2: it waited 3 seconds between tries, and not after the last (saw $sleeps sleeps)" "$rc"
rc=0; [ "$(grep -c 'test-refusal-body' "$out")" -ge 5 ] || rc=1
check "job 2: each of the 5 refusals is logged with GitLab's answer body" "$rc"
rc=0; grep -qi 'could not open' "$out" && grep -qi 'merge request' "$out" || rc=1
check "job 2: the failure says it could not open the merge request" "$rc"
rc=0; grep -i 'could not open' "$out" | grep -q '400' && grep -q 'test-refusal-body' "$out" || rc=1
check "job 2: the failure shows the last status (400) and body" "$rc"
rc=0; ! grep -q -e '^PUT' -e '^DELETE' "$aux/api.log" || rc=1
check "job 2: with every try refused, no older merge request is closed and no branch deleted" "$rc"
rc=0; ! grep -q '^PUT /merge_requests/[0-9]*/merge' "$aux/api.log" && [ ! -s "$aux/merge.log" ] || rc=1
check "job 2: with every try refused, no merge PUT is sent" "$rc"
rc=0; ! grep -rq --exclude-dir=pristine -e "$fake" -e "$fakejob" "$out" "$aux" || rc=1
check "job 2: the token is in neither the output nor any log after five refusals" "$rc"
rc=0; ! grep -q -e 'source_branch=' -e 'target_branch=' -e 'PRIVATE-TOKEN' "$out" || rc=1
check "job 2: the refused requests themselves are not logged" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# a long answer body is cut to 300 characters in the log
run_push "$out" mropen400long
rcm=$rc
rc=0; [ "$rcm" -ne 0 ] && grep -q 'x\{50\}' "$out" || rc=1
check "job 2: a long refusal is still logged, and the job fails (exit $rcm)" "$rc"
rc=0; ! grep -q 'x\{301\}' "$out" && ! grep -q 'TAIL-MARK-BEYOND-CUT' "$out" || rc=1
check "job 2: a refusal's answer body is cut to at most 300 characters" "$rc"
oldmr=

# Run 9: hooks and an fsmonitor script left in the checkout's .git: none may run, and
# no git command may have the token in its environment or lack the switches that
# turn hooks and fsmonitor off.
run_push "$out" hook
rc6=$rc
rc=0; [ "$rc6" -eq 0 ] || rc=1
check "job 2: the job still succeeds with hooks and an fsmonitor script planted (exit $rc6)" "$rc"
rc=0; [ ! -e "$aux/hook-ran" ] && [ ! -e "$aux/fsmonitor-ran" ] || rc=1
check "job 2: no planted hook and no planted fsmonitor ran" "$rc"
[ "$rc" -eq 0 ] || sed "s/^/     git call: /" "$aux/git.log"
calls=$(grep -c '^git ' "$aux/git.log" || true)
bad_env=$(grep '^git ' "$aux/git.log" | grep -vc '^git UNSET ' || true)
bad_off=$(grep '^git ' "$aux/git.log" | grep -vc ' hooks=y fsm=y ' || true)
rc=0; [ "$calls" -ge 6 ] || rc=1
check "job 2: git ran (saw $calls calls)" "$rc"
rc=0; [ "$bad_env" -eq 0 ] || rc=1
check "job 2: no git command had the token in its environment ($bad_env did)" "$rc"
rc=0; [ "$bad_off" -eq 0 ] || rc=1
check "job 2: every git command ran with hooks and fsmonitor off ($bad_off did not)" "$rc"
rc=0; grep -q 'git .*push.*https://gitlab.invalid/ai/orbit-site.git' "$aux/shim.log" || rc=1
check "job 2: the push to GitLab still happened" "$rc"

# Run 10: a clean filter in the checkout's .git config -> refused, nothing run.
run_push "$out" cfg
rc7=$rc
rc=0; [ "$rc7" -ne 0 ] && grep -q "checkout's git" "$out" || rc=1
check "job 2: a filter in the checkout's git config stops the job and says so (exit $rc7)" "$rc"
rc=0; [ ! -e "$aux/filter-ran" ] || rc=1
check "job 2: no planted clean filter ran" "$rc"
rc=0; [ -z "$("$realgit" for-each-ref 'refs/heads/docs/import-*')" ] && [ ! -s "$aux/api.log" ] && ! grep -q 'push' "$aux/shim.log" || rc=1
check "job 2: nothing was committed, pushed or sent to GitLab" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# Run 10b: other things the runner's clone does not write are refused the same way
# before any call to GitLab; what it does write is not.
for sc in cfgonly include worktreecfg fsmonitorcfg; do
  run_push "$out" "$sc"
  rcz=$rc
  rc=0; [ "$rcz" -ne 0 ] && grep -q "checkout's git" "$out" && [ ! -s "$aux/api.log" ] && [ ! -e "$aux/filter-ran" ] && [ ! -e "$aux/fsmonitor-ran" ] || rc=1
  check "job 2: a checkout git config with $sc is refused before anything is sent (exit $rcz)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
done
run_push "$out" runnerinc
rcz=$rc
rc=0; [ "$rcz" -eq 0 ] && grep -q 'set to merge' "$out" && ! grep -q "checkout's git" "$out" || rc=1
check "job 2: runnerinc, the runner's layout (include.path to <checkout>.tmp/.gitlab-runner.ext.conf with its keys and lfs.repositoryformatversion), is accepted (exit $rcz)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
# refused, and the refusal names the key: <scenario>:<key>
for pair in increl:include.path incwork:include.path incgit:include.path include:include.path \
  incelse:include.path inclink:include.path inctab:include.path \
  incevil:include.path incgtpl:include.path incsib:include.path incdots:include.path incdotsame:include.path \
  incdirlink:include.path increlcwd:include.path \
  incssh:core.sshCommand incfsmon:core.fsmonitor incfilter:filter.x.clean incnest:core.sshCommand \
  incnestmiss:include.path includeif:includeif.gitdir:/x.path nlreal:core.sshCommand inccycle:"could not list"; do
  sc=${pair%%:*}; key=${pair#*:}
  run_push "$out" "$sc"
  rcz=$rc
  rc=0; [ "$rcz" -ne 0 ] && grep -qiF "$key" "$out" && [ ! -s "$aux/api.log" ] && [ ! -e "$aux/filter-ran" ] && [ ! -e "$aux/fsmonitor-ran" ] || rc=1
  [ "$sc" = inccycle ] || grep -q "checkout's git" "$out" || rc=1
  check "job 2: a checkout git config with $sc is refused, naming $key (exit $rcz)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
  # the listing file lives in the script's own scratch folder: nothing is left in TMPDIR
  rc=0; [ -z "$(ls -A scratch-tmp)" ] || rc=1
  check "job 2: after refusing $sc, nothing is left in TMPDIR" "$rc"
  # shellcheck disable=SC2012 # a debug listing of a scratch directory, printed on failure
  [ "$rc" -eq 0 ] || ls -A scratch-tmp | sed 's/^/     left: /'
done
run_push "$out" nlval
rcz=$rc
rc=0; [ "$rcz" -eq 0 ] && grep -q 'set to merge' "$out" && ! grep -q "checkout's git" "$out" || rc=1
check "job 2: nlval, a remote.origin.url holding a newline and text shaped like core.sshCommand, is one value and is accepted (exit $rcz)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
run_push "$out" runnerlike
rcz=$rc
rc=0; [ "$rcz" -eq 0 ] && grep -q 'set to merge' "$out" || rc=1
check "job 2: the keys a runner's clone writes (remote, credential, url rewrite, ...) are accepted (exit $rcz)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# Runs 11 and 12: an older import merge request (!7) is open, and a fork's (!8,
# another source project) that must never be touched. Run 11: the new merge
# request is opened first, and only then is !7 closed and its branch deleted.
# Run 12: the push fails, so there is no new merge request, and !7 stays open.
oldmr=1
run_push "$out" second
rc8=$rc
n_post=$(grep -n '^POST /merge_requests' "$aux/api.log" | head -n 1 | cut -d: -f1)
n_close=$(grep -n '^PUT /merge_requests/7|state_event=close' "$aux/api.log" | head -n 1 | cut -d: -f1)
n_del=$(grep -n '^DELETE /repository/branches/docs%2Fimport-20260101-0000' "$aux/api.log" | head -n 1 | cut -d: -f1)
rc=0; [ "$rc8" -eq 0 ] || rc=1
check "job 2: with an older import merge request open, the job exits 0 (exit $rc8)" "$rc"
rc=0; [ -n "$n_post" ] && [ -n "$n_close" ] && [ "$n_post" -lt "$n_close" ] || rc=1
check "job 2: the new merge request is opened before the older one is closed" "$rc"
rc=0; [ -n "$n_close" ] && [ -n "$n_del" ] && [ "$n_close" -lt "$n_del" ] || rc=1
check "job 2: the older merge request's branch is deleted after it is closed" "$rc"
rc=0; ! grep -q -e '/merge_requests/8' -e 'import-20260102' "$aux/api.log" || rc=1
check "job 2: a fork's import merge request is left alone" "$rc"
rc=0; ! grep -q -e 'PUT /merge_requests/42|state_event' "$aux/api.log" || rc=1
check "job 2: the new merge request is not closed" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/api.log"

run_push "$out" pushfail
rc9=$rc
rc=0; [ "$rc9" -ne 0 ] || rc=1
check "job 2: a failed push fails the job (exit $rc9)" "$rc"
rc=0; ! grep -q -e '^POST /merge_requests' -e 'state_event=close' -e '^DELETE' "$aux/api.log" || rc=1
check "job 2: after a failed push nothing was opened, and no older merge request or branch was touched" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/api.log"

# Run 13: an older import merge request is open and the artifact is what main
# has (upstream reverted): it is still closed, with its branch, and no new merge
# request is opened.
run_push "$out" nothing
rc10=$rc
rc=0; [ "$rc10" -eq 0 ] && grep -q 'nothing new' "$out" || rc=1
check "job 2: nothing new exits 0 and says so (exit $rc10)" "$rc"
rc=0; grep -q '^PUT /merge_requests/7|state_event=close' "$aux/api.log" \
  && grep -q '^DELETE /repository/branches/docs%2Fimport-20260101-0000' "$aux/api.log" || rc=1
check "job 2: with nothing new, the older import merge request and its branch are still closed" "$rc"
rc=0; ! grep -q -e '^POST /merge_requests' -e 'import-20260102' "$aux/api.log" || rc=1
check "job 2: no new merge request is opened, and the fork's is left alone" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
oldmr=

# Run 14: branches an earlier run left behind. !7 (open) keeps its branch; the
# branch of a fork's merge request (!8) does not count; another name and main
# are not import branches. The clean-up comes before the merge request.
oldmr=1; stale=1
run_push "$out" second
rc11=$rc
rc=0; [ "$rc11" -eq 0 ] || rc=1
check "job 2: with stale branches about, the job exits 0 (exit $rc11)" "$rc"
rc=0; grep -q '^DELETE /repository/branches/docs%2Fimport-20260103-0000' "$aux/api.log" \
  && grep -q '^DELETE /repository/branches/docs%2Fimport-20260102-0000' "$aux/api.log" || rc=1
check "job 2: import branches with no open merge request of this project are deleted" "$rc"
n_stale=$(grep -n '^DELETE /repository/branches/docs%2Fimport-20260103' "$aux/api.log" | head -n 1 | cut -d: -f1)
n_post=$(grep -n '^POST /merge_requests' "$aux/api.log" | head -n 1 | cut -d: -f1)
rc=0; [ -n "$n_stale" ] && [ -n "$n_post" ] && [ "$n_stale" -lt "$n_post" ] || rc=1
check "job 2: they are deleted at the start, before the merge request" "$rc"
rc=0; [ "$(grep -c '^DELETE /repository/branches/docs%2Fimport-20260101' "$aux/api.log")" -eq 1 ] \
  && ! grep -q -e 'branches/main' -e 'branches/docs%2Fimporter' "$aux/api.log" || rc=1
check "job 2: the branch of an open merge request is kept until that merge request is closed, and others are not touched" "$rc"
rc=0; ! grep -q -e 'import-20260104' -e 'import-20260105' "$aux/api.log" && grep -q 'keeping docs/import-20260104-0000' "$out" || rc=1
check "job 2: a branch under an hour old, or of unknown age, is kept" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/api.log"
oldmr=; stale=

# Run 15: a dry run with a changed archive, stale branches and an older merge
# request about. It reports, and touches nothing: the checkout is as it was
# (tracked files, branches, git objects) and GitLab got no write.
oldmr=1; stale=1; dry=1
objs0=$(find .git/objects -type f | wc -l)
run_push "$out" second
rc12=$rc
rc=0; [ "$rc12" -eq 0 ] && grep -q 'DRY_RUN: would push' "$out" && grep -q 'closing !7' "$out" \
  && grep -q 'deleting docs/import-20260103-0000' "$out" || rc=1
check "job 2: a dry run exits 0 and reports what it would push, close and delete (exit $rc12)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ -z "$("$realgit" status --porcelain --untracked-files=no)" ] || rc=1
check "job 2: a dry run left the checkout as it was" "$rc"
rc=0; [ "$("$realgit" rev-parse --abbrev-ref HEAD)" = "$base" ] && [ -z "$("$realgit" for-each-ref 'refs/heads/docs/import-*')" ] \
  && [ -z "$("$realgit" diff --cached --name-only)" ] || rc=1
check "job 2: a dry run made no branch and staged nothing" "$rc"
rc=0; [ "$(find .git/objects -type f | wc -l)" -eq "$objs0" ] || rc=1
check "job 2: a dry run wrote no git object to the checkout" "$rc"
rc=0; ! grep -q -e '^PUT' -e '^POST' -e '^DELETE' "$aux/api.log" && ! grep -q 'https://' "$aux/shim.log" || rc=1
check "job 2: a dry run sent GitLab no write and pushed nothing" "$rc"
oldmr=; stale=; dry=

# Run 16: the publish stages nothing from the checkout's own index: files the
# checkout had staged are not in the commit.
run_push "$out" stage
rc13=$rc
changed=$("$realgit" diff --name-only "$basecommit" "$tip" 2>/dev/null || true)
rc=0; [ "$rc13" -eq 0 ] || rc=1
check "job 2: the job succeeds when other files are staged in the checkout (exit $rc13)" "$rc"
rc=0; [ -n "$changed" ] && ! printf '%s\n' "$changed" | grep -qv -e '^assets/docs/' || rc=1
check "job 2: the commit changes only assets/docs" "$rc"
[ "$rc" -eq 0 ] || printf '%s\n' "$changed" | sed 's/^/     changed: /'
rc=0; ! "$realgit" cat-file -e "$tip:evil.txt" 2>/dev/null || rc=1
check "job 2: a file staged in the checkout is not in the commit" "$rc"
check_merge_calls "run 16"

# Run 17: GitLab answers the merge request POST 2xx with no iid, an older merge
# request is open -> the job stops before it closes anything.
oldmr=1
run_push "$out" noiid
rc16=$rc
rc=0; [ "$rc16" -ne 0 ] && grep -q 'no numeric iid' "$out" || rc=1
check "job 2: an answer without an iid stops the job (exit $rc16)" "$rc"
rc=0; ! grep -q -e 'state_event=close' -e '^DELETE' "$aux/api.log" || rc=1
check "job 2: no merge request was closed and no branch deleted" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
oldmr=

# Runs 18 on: hostile archives, and answers from GitLab that do not add up. Each
# is refused with a reason, before the script writes anything to GitLab, pushes
# or makes a branch, and no token is shown.
refused() { # refused <scenario> <what it is> <text the refusal must carry>
  run_push "$out" "$1"
  rcx=$rc
  ok=0
  [ "$rcx" -ne 0 ] && grep -q -e "$3" "$out" || ok=1
  check "job 2 refuses $2 (exit $rcx)" "$ok"
  [ "$ok" -eq 0 ] || sed 's/^/     /' "$out"
  ok=0
  ! grep -q -e '^PUT' -e '^POST' -e '^DELETE' "$aux/api.log" && ! grep -q 'push' "$aux/shim.log" \
    && [ -z "$("$realgit" for-each-ref 'refs/heads/docs/import-*')" ] || ok=1
  check "job 2: after refusing $2, nothing was written to GitLab, pushed or branched" "$ok"
  ok=0; ! grep -rq --exclude-dir=pristine -e "$fake" -e "$fakejob" "$out" "$aux" || ok=1
  check "job 2: after refusing $2, no token is in the output or any log" "$ok"
}
refused symlinkfile "a symlink in the archive" "is not a regular file"
refused device "a device node in the archive" "is not a regular file"
refused traversal "a path that climbs out of assets/docs" "is not a file the import writes"
refused absolute "an absolute path" "is not a file the import writes"
refused outside "a file outside assets/docs" "is not a file the import writes"
refused subdir "a path below assets/docs" "is not a file the import writes"
refused badtype "an .html file" "is not a file the import writes"
refused webp "a .webp file" "is not a file the import writes"
refused badname "a name with capitals" "is not a file the import writes"
refused unknown "a page for a source that is not listed" "is not a file the import writes"
refused dup "the same name twice" "in the archive twice"
refused missing "an archive without one of the pages" "missing:"
refused pictoomany "too many entries (N pages, the index and 16*N+1 pictures; the old limit was 64 and a test of it is gone, see picsmax)" "more than"
refused toolarge "a file over the size cap" "is larger than"
refused toomuch "too many bytes in all" "bytes in all"
refused notzip "a file that is not a zip" "not a zip archive"
refused notjson "a page that is not JSON" "readme.json: not JSON"
refused notobject "a page that is not an object" "not a JSON object"
refused xss "an index colour that is markup" "index.json sources\[0\]: c is"
refused badid "a section id with a quote" "sections\[1\].id"
refused extrakey "a section with an extra key" "sections\[0\] does not have exactly"
refused tampered "a changed tracked file in the checkout" "tracked files differ from HEAD"
refused wrongproject "an answer that names another project" "not ai/orbit-site"
refused mainjob "an import job whose ref is main, not dev (#129)" "successful import_docs jobs"
refused nojob "a pipeline with no successful import job" "successful import_docs jobs"
refused failedjob "an import job that failed" "successful import_docs jobs"
refused wrongsha "an import job at another commit" "successful import_docs jobs"
refused wrongpipeline "an import job of another pipeline" "successful import_docs jobs"
refused twojobs "two import jobs" "successful import_docs jobs"

# Pictures (#72). The import copies each upstream picture into assets/docs/img/, so the archive
# may carry that folder and files assets/docs/img/<16 hex>.(png|jpg|webp|gif) of at most 1 MiB,
# each a real picture of its extension and used by a page, and nothing else under it. Every
# refusal below is paired with an accepted archive that differs in the thing refused (pic,
# picnodir, picall, pic1mib, picsmax), and each accepted archive's pictures must reach the
# merge request exactly (check_pics).
check_pics() { # check_pics <label>: the pushed commit's assets/docs/img/ is exactly the archive's, each file named by its bytes
  want=$(cat "$aux/artifact.zip.imgs")
  have=$("$realgit" ls-tree -r --name-only "$tip" -- assets/docs/img | sed 's#^assets/docs/img/##' | sort)
  rc=0; [ "$have" = "$want" ] || rc=1
  check "$1: the merge request's assets/docs/img/ is exactly the archive's ($(printf '%s' "$want" | grep -c . || true) pictures)" "$rc"
  [ "$rc" -eq 0 ] || { printf '%s\n' "$want" | sed 's/^/     archive: /'; printf '%s\n' "$have" | sed 's/^/     pushed:  /'; }
  rc=0
  for f in $have; do
    case "$f" in
      [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9]*.webp)
        # a copy: <16hex of its original>-<width>.webp, and an original with that hash is pushed too
        o=${f%%-*}; w=${f#*-}; w=${w%.webp}
        case "$w" in ''|*[!0-9]*|0*) rc=1; continue ;; esac
        printf '%s\n' "$have" | grep -q "^$o\.\(png\|jpg\|webp\)$" || rc=1 ;;
      *)
        h=$("$realgit" show "$tip:assets/docs/img/$f" | sha256sum | cut -c1-16)
        [ "${f%.*}" = "$h" ] || rc=1 ;;
    esac
  done
  check "$1: every original is named by the first 16 hex of its own SHA-256, every copy is <16 hex of a pushed original>-<width>.webp" "$rc"
}
accepted() { # accepted <scenario> <what it is> <how many pictures it adds to the commit's own: all reach the merge request>
  want_n=$(($3 + nhead))
  run_push "$out" "$1"
  rcx=$rc
  ok=0; [ "$rcx" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || ok=1
  check "job 2 accepts $2 (exit $rcx)" "$ok"
  [ "$ok" -eq 0 ] || sed 's/^/     /' "$out"
  ok=0; [ "$("$realgit" ls-tree -r --name-only "$tip" -- assets/docs/img | grep -c . || true)" -eq "$want_n" ] || ok=1
  check "job 2: after accepting $2, the pushed commit holds $want_n pictures" "$ok"
  check_pics "job 2 ($1)"
}
accepted pic "an archive with one PNG picture that a page uses" 1
accepted picnodir "the same archive without a directory entry for img/" 1
accepted picall "a PNG, a JPEG, a GIF and a WebP picture, each named by its bytes" 4
accepted pic1mib "a picture of exactly 1 MiB" 1
nsrc=$(python3 -c "import json;print(len(json.load(open('tools/docs-sources.json'))))")
accepted picsmax "$((16 * nsrc)) pictures in all (the most the entry limit allows with $nsrc pages and the index)" $((16 * nsrc - nhead))
refused pictoomany "$((16 * nsrc + 1)) pictures (more entries than $nsrc pages, the index and $((16 * nsrc)) pictures)" "more than"
refused picsvg "an SVG in img/" "picsvg\|\.svg\|is not a file the import writes"
refused picupper "a picture whose name has upper-case hex" "is not a file the import writes"
refused picjpeg "a picture with the extension .jpeg" "is not a file the import writes"
refused picsub "a picture in a folder below img/" "is not a file the import writes"
refused picasfile "img as a file and not a folder" "is not a file the import writes\|not a directory"
refused pictoolarge "a picture of 1 MiB and one byte" "is larger than"
refused picmismatch "JPEG bytes named .png" "\.png"
refused picunused "a picture no page uses" "[0-9a-f]\{16\}\.png"
refused picsymlink "a symlink under img/" "is not a regular file"
refused picbadsrc "a page whose img climbs out of img/" "$page"
refused picraw "a page whose img points at raw.githubusercontent.com" "$page"

# The new layout (#201 step 1): search.json beside an index without text, and pictures tables with WebP copies. The
# publish accepts both layouts. nl: a page with a table naming one copy, the copy a WebP smaller than its original.
# Each refusal differs from an accepted archive in the one thing refused (nl, nlnocopy).
accepted_nl() { # accepted_nl <scenario> <what it is> <pictures it adds>: accepted, and search.json is in the merge request
  accepted "$1" "$2" "$3"
  rc=0; "$realgit" cat-file -e "$tip:assets/docs/search.json" 2>/dev/null || rc=1
  check "job 2: after accepting $2, the merge request holds assets/docs/search.json" "$rc"
  rc=0; "$realgit" show "$tip:assets/docs/index.json" | grep -q '"text"' && rc=1
  check "job 2: after accepting $2, the pushed index has no text" "$rc"
}
accepted_nl nl "a new-layout archive: search.json, an index without text, a table naming a WebP copy" 2
accepted nlnocopy "a new-layout archive with a table that names no copy" 1
run_push "$out" oldlayout
rcx=$rc
rc=0; [ "$rcx" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || rc=1
check "job 2: an archive in today's layout (index with text, no search.json, no table) is published as before (exit $rcx)" "$rc"
rc=0; ! "$realgit" cat-file -e "$tip:assets/docs/search.json" 2>/dev/null || rc=1
check "job 2: the old layout's merge request has no search.json" "$rc"
# Rollback: main holds the new layout (index without text, search.json) and the importer writes the old one (index with
# text) and the artifact, which job 1 made without a search.json, is a plain old-layout one. The night's run must
# publish the old layout whole: index with text, no search.json.
run_push "$out" rollback
rcx=$rc
rc=0; "$realgit" cat-file -e "$headsha:assets/docs/search.json" 2>/dev/null || rc=1
check "job 2: control: main holds a search.json before the rollback night" "$rc"
rc=0; [ "$rcx" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || rc=1
check "job 2: an old-layout archive over a new-layout main is published (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; ! "$realgit" cat-file -e "$tip:assets/docs/search.json" 2>/dev/null || rc=1
check "job 2: the rollback's merge request has no search.json" "$rc"
rc=0; "$realgit" show "$tip:assets/docs/index.json" | grep -q '"text"' || rc=1
check "job 2: the rollback's merge request has an index with text" "$rc"
refused nlorphan "a copy that no table names" '[0-9a-f]\{16\}-1440\.webp'
refused nlnotwebp "a file under a copy's name that is not WebP (text)" '[0-9a-f]\{16\}-1440\.webp'
refused nlpng "a file under a copy's name that is not WebP (PNG)" '[0-9a-f]\{16\}-1440\.webp'
refused nlmixed "a mixed layout (search.json beside an index with text in one section)" 'index\.json\|search\.json'
refused nlnosearch "an index without text and no search.json" 'index\.json\|search\.json\|text'
refused nlbadid "a search.json with a wrong id" 'search\.json'

# The merge request's assets/docs/img/ is exactly the archive's: main holds two pictures, 90
# (which the import no longer writes) and 91, besides the commit's own. picgone: the archive has
# only the commit's own, so both go.
# picswap: the archive has 91 and a new 92, so 90 goes, 91 is left alone and 92 is added.
run_push "$out" picgone
rcg=$rc
rc=0; [ "$rcg" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || rc=1
check "job 2: an archive without the two pictures main holds besides the commit's own is published (exit $rcg)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ "$("$realgit" ls-tree -r --name-only "$headsha" -- assets/docs/img | grep -c . || true)" -eq $((2 + nhead)) ] || rc=1
check "job 2: control: main held two pictures besides the commit's own" "$rc"
rc=0; [ "$("$realgit" ls-tree -r --name-only "$tip" -- assets/docs/img | sed 's#^assets/docs/img/##' | sort)" = "$headpics" ] || rc=1
check "job 2: pictures the import no longer writes are deleted from the merge request" "$rc"
rc=0; [ "$("$realgit" diff --name-status "$headsha" "$tip" -- assets/docs/img | grep -c '^D' || true)" -eq 2 ] || rc=1
check "job 2: the merge request deletes both" "$rc"
check_pics "job 2 (picgone)"
run_push "$out" picswap
rcw=$rc
rc=0; [ "$rcw" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || rc=1
check "job 2: an archive that drops one picture, keeps one and adds one is published (exit $rcw)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
check_pics "job 2 (picswap)"
d=$("$realgit" diff --name-status "$headsha" "$tip" -- assets/docs/img 2>/dev/null || true)
rc=0; [ "$(printf '%s\n' "$d" | grep -c '^D' || true)" -eq 1 ] && [ "$(printf '%s\n' "$d" | grep -c '^A' || true)" -eq 1 ] \
  && [ "$(printf '%s\n' "$d" | grep -c . || true)" -eq 2 ] || rc=1
check "job 2: it deletes the one picture dropped, adds the new one, and leaves the one kept alone" "$rc"
[ "$rc" -eq 0 ] || printf '%s\n' "$d" | sed 's/^/     /'
rc=0; changed=$("$realgit" diff --name-only "$headsha" "$tip" 2>/dev/null | grep -v '^assets/docs/img/' || true); [ "$changed" = "$appendfile" ] || [ "$(printf '%s\n' "$changed" | sort)" = "$(printf '%s\n' "$appendfile" "assets/docs/$page" | sort)" ] || rc=1
check "job 2: apart from pictures the commit changes only the pages that changed" "$rc"

# The publish runs the lint's "the imported docs carry no script" check itself:
# the artifact is untrusted, and the import merge request's lint is not the only
# line of defence. A docs page whose section html carries script-capable markup
# is refused with the lint's wording, before any write to GitLab, any push or any
# branch. The same artifact without the script is published as usual.
# script_refused <scenario> <what it is>
script_refused() {
  refused "$1" "$2" 'carries script\|carry no script'
  rc=0; grep -q "$page" "$out" || rc=1
  check "job 2: the refusal of $2 names the page ($page)" "$rc"
}
script_refused scriptel "a script element in a docs page"
script_refused handler "an onerror handler in a docs page"
script_refused jsurl "an encoded javascript: link in a docs page"
script_refused svgel "an svg element in a docs page"
# control: harmless html in the same place is published as today
run_push "$out" benign
rcb=$rc
rc=0; [ "$rcb" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || rc=1
check "job 2: the same page with harmless html (entities, on x=, data: in prose) is published (exit $rcb)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; grep -q '^POST /merge_requests' "$aux/api.log" && grep -q 'push' "$aux/shim.log" \
  && printf '%s' "$tip" | grep -Eq '^[0-9a-f]{40}$' || rc=1
check "job 2: the harmless page was pushed and a merge request opened" "$rc"
rc=0; ! grep -q -e 'carries script' -e 'carry no script' "$out" || rc=1
check "job 2: the harmless page is not reported as carrying script" "$rc"

# ---------------------------------------------------------------- warnings (#82) --
# The archive carries import-warnings.txt beside assets/docs/: UTF-8, one warning per line,
# repo<TAB>path<TAB>kind<TAB>message, the repo/path a pair of tools/docs-sources.json, the kind
# one of a fixed set, the message at most 300 characters with no control, bidi or separator
# character; at most 200 lines of at most 400 characters. A file that breaks a rule, or no file,
# is refused as a bad page is (W5, W6). Otherwise, once the merge request is set to merge (or
# with nothing new, before the job stops), the publish rewrites the one issue titled exactly
# "Docs import warnings" with label docs-import that the token's own user wrote (GET /user,
# GET /issues?labels=docs-import&author_id=<id>&state=all): PUT /issues/:iid, or POST /issues
# when there is none. The body is sent from a file: a fixed first paragraph (with the pipeline
# id, 77), then `none`, or per source a `### <repo>/<path>` heading and one four-backtick fence
# holding `<kind>  <message>` lines, every backtick in a message made '. Nothing there can fail
# the job. The fake GitLab's user is 4242 and its issue !5, open, unless the scenario says.
body="$aux/issue-body"
"$realpython" -c '
import json
for s in json.load(open("tools/docs-sources.json")): print("### %s/%s" % (s["repo"], s["path"]))
' > "$aux/headings"
issue_puts() { grep -c '^PUT /issues/' "$aux/api.log" || true; }
issue_posts() { grep -c '^POST /issues' "$aux/api.log" || true; }
show_body() { [ -f "$body" ] && sed 's/^/     body: /' "$body" || echo "     (no issue body was sent from a file)"; }
# in_fence <text>: the text is in the body, and every line holding it is inside a ```` fence
in_fence() {
  [ -f "$body" ] && awk -v t="$1" '$0 == "````" { f = !f; next } index($0, t) { n++; if (!f) bad++ } END { exit !(n > 0 && bad == 0) }' "$body"
}
# fence_lines: every line inside a fence starts with a kind and two spaces; prints how many there are
fence_lines() {
  awk '$0 == "````" { f = !f; next } f { n++; if ($0 !~ /^(link-cleaned|link-dropped|block-lost-text|block-unclosed|picture-not-copied|picture-not-sized|skip-unmatched|more)  /) bad++ }
    END { if (bad) print -1; else print n + 0 }' "$body"
}
warn_ok() { # warn_ok <scenario> <what it is>: the job exits 0 and the merge request is set to merge
  run_push "$out" "$1"
  rcx=$rc
  ok=0; [ "$rcx" -eq 0 ] && grep -q 'set to merge when the pipeline passes' "$out" || ok=1
  check "W job 2 publishes $2 (exit $rcx)" "$ok"
  [ "$ok" -eq 0 ] || sed 's/^/     /' "$out"
}
# the issue calls come after the merge request is set to merge
issue_after_merge() {
  lm=$(grep -n '^PUT /merge_requests/42/merge' "$aux/api.log" | tail -n 1 | cut -d: -f1)
  fic=$(grep -n -e '^GET API:/user' -e '^GET /issues' -e '^PUT /issues/' -e '^POST /issues' "$aux/api.log" | head -n 1 | cut -d: -f1)
  rc=0; [ -n "$lm" ] && [ -n "$fic" ] && [ "$lm" -lt "$fic" ] || rc=1
  check "W $1: the warnings issue is touched only after the merge request is set to merge" "$rc"
}

# W1: an empty file and nothing new -> the issue's body says none, it is PUT, the job exits 0
run_push "$out" warn-none
rcx=$rc
rc=0; [ "$rcx" -eq 0 ] && grep -q 'nothing new' "$out" || rc=1
check "W1 warn-none: nothing new with an empty warnings file exits 0 and says nothing new (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; grep -q '^PUT /issues/5' "$aux/api.log" && [ "$(issue_posts)" -eq 0 ] || rc=1
check "W1 warn-none: the bot's issue !5 is updated with a PUT (no new issue)" "$rc"
rc=0; [ -f "$body" ] && grep -qx 'none' "$body" && ! grep -q '^### ' "$body" && ! grep -q '`' "$body" || rc=1
check "W1 warn-none: the body says none, with no heading and no fence" "$rc"
[ "$rc" -eq 0 ] || show_body
rc=0; [ -f "$body" ] && sed -n '1,/^none$/p' "$body" | grep -q '\b77\b' || rc=1
check "W1 warn-none: the first paragraph names the pipeline (77)" "$rc"

# W2: two sources' warnings -> two headings, each source's lines in one four-backtick fence, each line its kind first
warn_ok warn-some "an archive with warnings for two sources"
issue_after_merge warn-some
rc=0; grep -q '^PUT /issues/5' "$aux/api.log" && [ "$(issue_posts)" -eq 0 ] || rc=1
check "W2 warn-some: the bot's issue !5 is updated with a PUT" "$rc"
rc=0; [ -f "$body" ] && [ "$(grep -c '^### ' "$body")" -eq 2 ] && ! grep '^#' "$body" | grep -qvxF -f "$aux/headings" || rc=1
check "W2 warn-some: the body has two ### <repo>/<path> headings, both listed sources" "$rc"
rc=0; [ -f "$body" ] && [ "$(grep -cx '````' "$body")" -eq 4 ] && [ "$(fence_lines)" -eq 3 ] || rc=1
check "W2 warn-some: two four-backtick fences hold the three lines, each starting with its kind and two spaces" "$rc"
[ "$rc" -eq 0 ] || show_body
rc=0; in_fence 'link-cleaned  link address cleaned' && in_fence 'link-dropped  link dropped' && in_fence 'picture-not-copied  picture not copied: WIDE' || rc=1
check "W2 warn-some: each warning arrives inside a fence, prefixed by its kind (the 300-character one too)" "$rc"
rc=0; [ -f "$body" ] && awk '/^### /{h=$0} $0 ~ /WIDE/ {print h}' "$body" | grep -q "^### $(sed -n 2p "$aux/headings" | cut -c5-)\$" || rc=1
check "W2 warn-some: a source's warning sits under its own heading" "$rc"
rc=0; grep '^GET /issues ' "$aux/issues.log" | grep -q 'author_id=4242' && grep '^GET /issues ' "$aux/issues.log" | grep -q 'labels=docs-import' \
  && grep '^GET /issues ' "$aux/issues.log" | grep -q 'state=all' || rc=1
check "W2 warn-some: the issue is looked up by label docs-import, the token's own user (author_id=4242) and state=all" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/issues.log"
# W10: token hygiene, on the same run
rc=0; grep -q '^GET API:/user import$' "$aux/tok.log" && grep -q '^GET /issues import$' "$aux/tok.log" && grep -q '^PUT /issues/5 import$' "$aux/tok.log" || rc=1
check "W10 warn-some: GET /user, GET /issues and PUT /issues/5 carry the import token (PRIVATE-TOKEN)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/tok.log"
rc=0; [ ! -s "$aux/npm.log" ] && ! grep -qv -e '^node -e$' -e '^node tools/ci/docs-shape.mjs$' -e '^node tools/ci/docs-markup.mjs$' "$aux/node.log" && [ ! -s "$aux/node-bad.log" ] || rc=1
check "W10 warn-some: no npm, node only for -e and the checks, and never while the header file is on disk" "$rc"
[ "$rc" -eq 0 ] || { cat "$aux/npm.log" "$aux/node.log" "$aux/node-bad.log" | sed 's/^/     /'; }
rc=0; grep '^PUT /issues/5' "$aux/api.log" | grep -q '|description@' && ! grep -q 'description=' "$aux/api.log" || rc=1
check "W10 warn-some: the body is sent from a file (description@file), never as an argument" "$rc"
rc=0; [ -f "$body" ] && ! grep -q -e "$fake" -e "$fakejob" "$body" && ! grep -rq --exclude-dir=pristine -e "$fake" -e "$fakejob" "$out" "$aux" || rc=1
check "W10 warn-some: no token is in the body file, the output or any log" "$rc"
rc=0; [ -n "$tip" ] && ! "$realgit" ls-tree -r --name-only "$tip" | grep -qx 'import-warnings.txt' \
  && ! "$realgit" diff --name-only "$basecommit" "$tip" | grep -qv '^assets/docs/' || rc=1
check "W10 warn-some: import-warnings.txt is not in the pushed commit, which changes only assets/docs" "$rc"

# W3: mentions, references and quick actions in a message stay inside the fence
warn_ok warn-mention "an archive whose warning holds @someone, #1, !2, Closes #1 and /close"
rc=0; in_fence '@someone' && in_fence 'Closes #1' && in_fence '/close' || rc=1
check "W3 warn-mention: @someone, Closes #1 and /close appear only inside the fence" "$rc"
[ "$rc" -eq 0 ] || show_body
rc=0; [ -f "$body" ] && ! grep -q '^[/@!]' "$body" && ! grep '^#' "$body" | grep -qvxF -f "$aux/headings" || rc=1
check "W3 warn-mention: no body line starts with /, @ or !, and none with # but a ### <repo>/<path> heading" "$rc"
[ "$rc" -eq 0 ] || show_body

# W4: backticks in a message cannot close the fence
warn_ok warn-fence "an archive whose warning holds four and twelve backticks"
rc=0; [ -f "$body" ] && ! grep '`' "$body" | grep -qvx '````' || rc=1
check "W4 warn-fence: no backtick survives in the body but the fences" "$rc"
rc=0; [ -f "$body" ] && [ "$(grep -cx '````' "$body")" -eq $((2 * $(grep -c '^### ' "$body"))) ] && [ "$(grep -c '^### ' "$body")" -eq 1 ] || rc=1
check "W4 warn-fence: exactly two fence lines for the one source" "$rc"
rc=0; in_fence "link-dropped  a '''' b '''''''''''' c" || rc=1
check "W4 warn-fence: the message arrives with each backtick made '" "$rc"
[ "$rc" -eq 0 ] || show_body

# W5, W6: a warnings file that breaks a rule, or none, is refused as a bad page is. The refusal is for
# what the file holds, not for its being there (a publish that does not know the file refuses it as
# "is not a file the import writes").
warn_refused() { # warn_refused <scenario> <what it is> <text the refusal must carry>
  refused "$1" "$2" "$3"
  rc=0; ! grep -q 'is not a file the import writes' "$out" || rc=1
  check "W job 2: the refusal of $2 is not for an unknown entry" "$rc"
}
warn_refused warn-control "a warning holding U+001B (ESC)" 'import-warnings\.txt.*\(line \|:\)2\([^0-9]\|$\)'
warn_refused warn-bidi "a warning holding U+202E" 'import-warnings\.txt.*\(line \|:\)2\([^0-9]\|$\)'
warn_refused warn-badrepo "a warning for a repo not in the sources" 'import-warnings\.txt'
warn_refused warn-badkind "a warning of an unknown kind" 'import-warnings\.txt'
warn_refused warn-long "a warning line of 401 characters" 'import-warnings\.txt'
warn_refused warn-many "201 warning lines" 'import-warnings\.txt'
warn_refused warn-missing "an archive without import-warnings.txt" 'missing.*import-warnings\.txt\|import-warnings\.txt.*missing'
# control: 200 lines (the most) are published
warn_ok warn-max "an archive with 200 warning lines (the most allowed)"
rc=0; [ -f "$body" ] && [ "$(fence_lines)" -eq 200 ] || rc=1
check "W6 warn-max: all 200 lines reach the issue" "$rc"

# W11 (ALL-F19, ALL-F21, #138): a source with a `skip` entry whose heading upstream renamed makes the import write a
# skip-unmatched warning (#124). That is a warning for the standing issue, never a reason to refuse the artifact: the
# publish accepts the kind, publishes, and the line reaches the issue in a fence, kind first.
warn_ok warn-skip "an archive with a skip-unmatched warning (a stale skip entry)"
rc=0; [ -f "$body" ] && in_fence 'skip-unmatched  skip heading "Screenshots"' || rc=1
check "W11 warn-skip: the skip-unmatched line reaches the issue inside a fence, prefixed by its kind" "$rc"
[ "$rc" -eq 0 ] || show_body
# W11c (#201): a picture the import could not read gets a picture-not-sized warning, which the publish accepts like any
# other kind: it publishes, and the line reaches the issue in a fence, kind first.
warn_ok warn-sized "an archive with a picture-not-sized warning (a picture that could not be read)"
rc=0; [ -f "$body" ] && in_fence 'picture-not-sized  picture docs/img/broken.png' || rc=1
check "W11c warn-sized: the picture-not-sized line reaches the issue inside a fence, prefixed by its kind" "$rc"
[ "$rc" -eq 0 ] || show_body
# W11b: every kind import-docs.mjs writes, by say("<kind>" or warn(src, "<kind>", is a member of the python `kinds` set in
# the publish's check_warnings (read from that line, not found anywhere in the script); a kind added to the import alone
# would stop the nightly publish, as skip-unmatched did
pub_kinds=$(grep -E '^kinds = \{' tools/ci/nightly-publish.sh | grep -oE '"[a-z-]+"' | tr -d '"')
rc=0; [ -n "$pub_kinds" ] || rc=1
check "W11 the publish's kinds set is found in tools/ci/nightly-publish.sh" "$rc"
for k in $(grep -oE '(say\(|warn\(src, )"[a-z-]+"' tools/import-docs.mjs | grep -oE '"[a-z-]+"' | tr -d '"' | sort -u); do
  rc=0; printf '%s\n' "$pub_kinds" | grep -qx "$k" || rc=1
  check "W11 the publish's kinds set includes '$k', which the import writes" "$rc"
done

# W7: a look-alike by another user, and one by the bot with another title, are never touched; a new issue is made
warn_ok warn-lookalike "an archive whose only look-alike issues are another user's or titled otherwise"
rc=0; [ "$(issue_posts)" -eq 1 ] && [ "$(issue_puts)" -eq 0 ] || rc=1
check "W7 warn-lookalike: a new issue is created (one POST) and no look-alike is PUT" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/api.log"
rc=0; grep '^POST /issues' "$aux/api.log" | grep -q '|title=Docs import warnings\(|\|$\)' && grep '^POST /issues' "$aux/api.log" | grep -q '|labels=docs-import\(|\|$\)'   && grep '^POST /issues' "$aux/api.log" | grep -q '|description@' || rc=1
check "W7 warn-lookalike: the new issue is titled Docs import warnings, labelled docs-import, its body from a file" "$rc"
rc=0; [ -f "$body" ] && in_fence 'link-dropped  link dropped' || rc=1
check "W7 warn-lookalike: the new issue's body carries the warning in a fence" "$rc"

# W8: two matching issues of the bot's: nothing is edited, it is logged, the job still succeeds
warn_ok warn-two "an archive when the bot has two matching issues"
rc=0; [ "$(issue_posts)" -eq 0 ] && [ "$(issue_puts)" -eq 0 ] && grep -qi 'ambiguous' "$out" || rc=1
check "W8 warn-two: with two matching issues nothing is created or edited, and the log says ambiguous" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

# W9: the issue PUT fails (500): the job still exits 0, the merge request already set to merge
warn_ok warn-apifail "an archive when GitLab refuses the issue update (500)"
issue_after_merge warn-apifail
rc=0; grep -q '^PUT /issues/5' "$aux/api.log" && grep -q 'could not update the warnings issue' "$out" || rc=1
check "W9 warn-apifail: the update was tried, and the log says it could not update the warnings issue" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
# a closed issue and warnings: reopened in the same PUT; closed and none: updated, left closed
warn_ok warn-reopen "an archive with warnings when the bot's issue is closed"
rc=0; [ "$(issue_puts)" -eq 1 ] && grep '^PUT /issues/5' "$aux/api.log" | grep -q '|state_event=reopen\(|\|$\)' || rc=1
check "W9 warn-reopen: a closed issue with warnings is reopened (state_event=reopen) in its one PUT" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$aux/api.log"
warn_ok warn-closednone "an archive with no warnings when the bot's issue is closed"
rc=0; grep -q '^PUT /issues/5' "$aux/api.log" && ! grep -q 'state_event' "$aux/issues.log" && [ -f "$body" ] && grep -qx 'none' "$body" || rc=1
check "W9 warn-closednone: a closed issue with no warnings gets the body none and is left closed" "$rc"


# ---------------------------------------------------------------- translations (#125 stage 2) --
# `sh tools/ci/nightly-publish.sh translations` (job publish_translations) takes the artifact of translate_docs the
# way the docs mode takes import_docs's (spec 5): only the entries assets/docs-i18n/<lang>/<slug|index>.json,
# assets/i18n/<lang>.json, tools/i18n/state/<lang>.json and translate-report.json (never en.json, never assets/docs/);
# branch i18n/translate-<stamp>; target $CI_COMMIT_BRANCH, one of dev, batch-a, batch-b (never main); auto-merge only
# when the target is dev; the warnings issue is not touched. The docs mode stays dev-only and schedule-only.
# TR1-TR10, one scenario each; mktr.py makes the archive: every page and key kept in English (so its shape is good
# whatever the translation), with the entry the scenario plants.
cat > "$aux/mktr.py" <<'PY'
import hashlib, json, os, sys, zipfile
out, sc = sys.argv[1:3]
REG = 0o100644
def h16(s): return hashlib.sha256(s.encode('utf-8')).hexdigest()[:16]
# a catalogue value as the job fingerprints it (sourceText, tools/i18n/lib.mjs): text itself; a plural entry its
# [category, text] pairs in the fixed CLDR order, as compact JSON
def src(v): return json.dumps([[c, v[c]] for c in ('zero', 'one', 'two', 'few', 'many', 'other') if c in v], separators=(',', ':'), ensure_ascii=False) if isinstance(v, dict) else v
def dump(o): return json.dumps(o, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
srcs = json.load(open('tools/docs-sources.json'))
idx = json.load(open('assets/docs/index.json'))
en = json.load(open('assets/i18n/en.json'))
files = {}
entries = []
OLD, NEW = '2020-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z'
for n, s in enumerate(srcs):
    p = json.load(open('assets/docs/%s.json' % s['slug']))
    gen = idx['generated']          # the English the page was made from: the checkout's, unless the scenario says other
    if sc == 'tr-stale' or (sc == 'tr-onepage' and n == 0): gen = OLD
    if sc == 'tr-newer': gen = NEW
    # the layout of #145: each section's first key is en, the hash16 of the English section; source is {generated, kept}
    p['sections'] = [dict([('en', h16(json.dumps([x['title'], x['html'], x['subs']], separators=(',', ':'), ensure_ascii=False)))] + list(x.items())) for x in p['sections']]
    p['source'] = {'generated': gen, 'kept': [x['id'] for x in p['sections']]}
    if sc == 'tr-script' and n == 0: # a script in a section the translation made (so not kept in English)
        p['source']['kept'] = [x['id'] for x in p['sections'][1:]]
        p['sections'][0]['html'] = '<p>x</p><script>alert(1)</script>'
    files['assets/docs-i18n/de/%s.json' % s['slug']] = dump(p)
    q = {k: v for k, v in p.items()}
    q['sections'] = [{k: v for k, v in x.items() if k != 'html'} for x in p['sections']]
    entries.append(q)
files['assets/docs-i18n/de/index.json'] = dump({'generated': idx['generated'], 'sources': entries})
files['assets/i18n/de.json'] = dump(en)
# the two 404 texts are kept in English only in tr-keep404 (#199 ALL-S1): pages.mjs leaves a language out of the 404 page for that
nf = ('notfound-line', 'notfound-link')
files['tools/i18n/state/de.json'] = dump({'catalogue': {k: h16(src(v)) for k, v in en.items()}, 'kept': [k for k in en.keys() if sc == 'tr-keep404' or k not in nf]})
files['translate-report.json'] = dump({'summary': 'de: 0 translated, 0 unchanged, %d kept' % len(en), 'languages': {'de': {'translated': 0, 'unchanged': 0, 'kept': len(en)}}})
extra = {
    'tr-en': ('assets/i18n/en.json', dump(en)),
    'tr-docs': ('assets/docs/x.json', b'{}'),
    'tr-other': ('tools/ci/serve.mjs', b'x'),
    'tr-html': ('assets/docs-i18n/de/x.html', b'<p>x</p>'),
    'tr-deep': ('assets/docs-i18n/de/sub/x.json', b'{}'),
}
# #125 review 8: an artifact that breaks one rule of the gate, the rest of it good
dp = 'assets/docs-i18n/de/%s.json' % srcs[0]['slug']
if sc == 'tr-catalogue': # a key of en.json missing from the catalogue
    first = next(iter(en)); files['assets/i18n/de.json'] = dump({k: v for k, v in en.items() if k != first})
if sc == 'tr-lang': files['assets/i18n/xx.json'] = dump(en) # a language tools/i18n/languages.json does not list
if sc == 'tr-half': del files['tools/i18n/state/de.json'] # a language present but not whole
if sc == 'tr-noreport': del files['translate-report.json']
if sc == 'tr-hostile': # a summary that tries to close its fence, run a quick action, mention, and hide text
    files['translate-report.json'] = dump({'summary': 'de: 0 translated\n````\n/close\n@everyone Closes #1\n\x1b[2Jhidden \u202egnirts\n```\nmore'})
def zi(name, mode):
    z = zipfile.ZipInfo(name); z.external_attr = mode << 16; z.compress_type = zipfile.ZIP_DEFLATED; return z
with zipfile.ZipFile(out, 'w') as z:
    for d in ('assets/', 'assets/docs-i18n/', 'assets/docs-i18n/de/', 'assets/i18n/', 'tools/', 'tools/i18n/', 'tools/i18n/state/'):
        z.writestr(zi(d, 0o040755), b'')
    for n, data in files.items(): z.writestr(zi(n, REG), data)
    if sc in extra: z.writestr(zi(extra[sc][0], REG), extra[sc][1])
PY
run_tr() { # run_tr <outfile> <scenario> <branch> <pipeline source>
  outfile=$1
  reset_tree
  for b in $("$realgit" for-each-ref --format='%(refname:short)' 'refs/heads/i18n/translate-*'); do "$realgit" branch -q -D "$b"; done
  rm -rf scratch-tmp; mkdir scratch-tmp
  rm -f "$aux"/api.log "$aux"/shim.log "$aux"/merge-n "$aux"/post-n "$aux"/merge.log "$aux"/git.log "$aux"/npm.log \
    "$aux"/node.log "$aux"/node-bad.log "$aux"/hook-ran "$aux"/fsmonitor-ran "$aux"/filter-ran "$aux"/tok.log "$aux"/issue-body "$aux"/issues.log "$aux"/mr-body
  : > "$aux/api.log"; : > "$aux/shim.log"; : > "$aux/merge.log"; : > "$aux/git.log"
  : > "$aux/npm.log"; : > "$aux/node.log"; : > "$aux/node-bad.log"; : > "$aux/mr-query.log"; : > "$aux/tok.log"; : > "$aux/issues.log"
  "$realpython" -W ignore "$aux/mktr.py" "$aux/artifact.zip" "$2"
  rc=0
  env -i HOME="$aux" ORBIT_SITE_IMPORT_TOKEN="$fake" CI_JOB_TOKEN="$fakejob" \
    FAKE_JOB="$fakejob" CI_PIPELINE_ID=77 HEADSHA="$basecommit" ZIP="$aux/artifact.zip" \
    CI_COMMIT_BRANCH="$3" CI_PIPELINE_SOURCE="$4" GIT_STRATEGY=clone \
    PATH="$pbin:$PATH" STATE="$aux" SCENARIO="$2" FAKE="$fake" \
    REAL_GIT="$realgit" REAL_NODE="$realnode" \
    TMPDIR="$tmp/scratch-tmp" CI_API_V4_URL=https://gitlab.invalid/api/v4 CI_PROJECT_ID=1 \
    CI_SERVER_HOST=gitlab.invalid CI_PROJECT_PATH=ai/orbit-site OLDMR= STALE= DRY_RUN= \
    sh tools/ci/nightly-publish.sh translations > "$outfile" 2>&1 || rc=$?
  trbranch=$("$realgit" for-each-ref --format='%(refname:short)' 'refs/heads/i18n/translate-*' | head -n 1)
}
tr_merge_puts() { grep -c '^PUT /merge_requests/42/merge' "$aux/api.log" || true; }
tr_issue_calls() { grep -c -e '^POST /issues' -e '^PUT /issues' "$aux/api.log" || true; }
# good: the merge request opens into the branch the pipeline is on (tb, not b: reset_tree and run_tr loop over b)
for pair in dev:schedule batch-a:web batch-b:web dev:web; do
  tb=${pair%%:*}; src=${pair##*:}
  run_tr "$out" tr-ok "$tb" "$src"
  rcz=$rc
  rc=0; [ "$rcz" -eq 0 ] && [ -n "$trbranch" ] && grep -q "^POST /merge_requests|.*source_branch=i18n/translate-" "$aux/api.log" || rc=1
  check "TR1 translations on $tb ($src): exit 0, branch i18n/translate-<stamp> made, merge request opened from it (exit $rcz)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
  rc=0; grep -q "^POST /merge_requests|.*target_branch=$tb|" "$aux/api.log" || grep -q "^POST /merge_requests|.*target_branch=$tb\$" "$aux/api.log" || rc=1
  check "TR2 translations on $tb: the merge request's target_branch is $tb" "$rc"
  rc=0; grep '^POST /merge_requests' "$aux/api.log" | grep -q 'title=Translations ' || rc=1
  check "TR3 translations on $tb: the merge request is titled \"Translations <date>\"" "$rc"
  rc=0; [ "$(tr_issue_calls)" -eq 0 ] || rc=1
  check "TR4 translations on $tb: the warnings issue is not touched" "$rc"
  if [ "$tb" = dev ]; then
    rc=0; [ "$(tr_merge_puts)" -ge 1 ] && [ "$(grep '^PUT /merge_requests/42/merge' "$aux/api.log" | grep -vc 'auto_merge=true' || true)" -eq 0 ] || rc=1
    check "TR5 translations on dev ($src): set to merge itself (auto_merge=true)" "$rc"
  else
    rc=0; [ "$(tr_merge_puts)" -eq 0 ] || rc=1
    check "TR5 translations on $tb: left open for review, no auto-merge" "$rc"
  fi
done
# the branch the artifact came from must be one of the three: nothing is sent to GitLab before refusing
for pair in main:web main:schedule feature/x:web release/1:web; do
  tb=${pair%%:*}; src=${pair##*:}
  run_tr "$out" tr-ok "$tb" "$src"
  rcz=$rc
  rc=0; [ "$rcz" -ne 0 ] && grep -qi 'branch' "$out" && [ ! -s "$aux/api.log" ] && [ -z "$trbranch" ] || rc=1
  check "TR6 translations on $tb ($src) is refused naming the branch, before any call to GitLab and with no branch made (exit $rcz)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
done
# entries outside the list are refused and named; nothing is pushed
for pair in tr-en:en.json tr-docs:assets/docs/x.json tr-other:tools/ci/serve.mjs tr-html:x.html tr-deep:sub/x.json; do
  sc=${pair%%:*}; named=${pair#*:}
  run_tr "$out" "$sc" dev schedule
  rcz=$rc
  rc=0; [ "$rcz" -ne 0 ] && grep -q -F "$named" "$out" && [ -z "$trbranch" ] && ! grep -q 'push' "$aux/shim.log" || rc=1
  check "TR7 $sc: an archive with $named is refused, naming it, and nothing is pushed (exit $rcz)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
done
# #125 review 8 and amendment 5: the gate has its refusals, each before anything ships. The archive is good but for one thing.
tr_refused() { # tr_refused <scenario> <what it holds> <regex (grep -i) naming what is wrong>
  run_tr "$out" "$1" dev schedule
  rcz=$rc
  rc=0; [ "$rcz" -ne 0 ] && grep -qi -e "$3" "$out" && [ -z "$trbranch" ] && ! grep -q '^POST /merge_requests' "$aux/api.log" \
    && ! grep -q 'push' "$aux/shim.log" || rc=1
  check "TR8 $1: an archive with $2 is refused, naming it, and nothing is pushed or opened (exit $rcz)" "$rc"
  [ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
}
tr_refused tr-script "a <script> in a section the translation made" 'script\|markup'
tr_refused tr-catalogue "a catalogue missing a key of en.json" 'catalogue\|assets/i18n/de\.json'
tr_refused tr-lang "a language that tools/i18n/languages.json does not list" 'xx\.json'
tr_refused tr-half "a language present without its state file" 'not whole\|state/de\.json'
tr_refused tr-noreport "no translate-report.json" 'translate-report\.json'
# the stamp: every page is made from the English the checkout holds (amendment 5), whether all are older, one is, or one is later
tr_refused tr-stale "every page made from an older English than the checkout's" 'generated'
tr_refused tr-onepage "one page made from an older English than the checkout's" 'generated'
tr_refused tr-newer "a page made from a later English than the checkout's" 'generated'
# a report whose summary tries to close its fence, run a quick action, mention, hide text: the merge request's
# description is the summary, in one fence, with no backtick, control or bidi character left
run_tr "$out" tr-hostile dev schedule
rcz=$rc
rc=0; [ "$rcz" -eq 0 ] && [ -f "$aux/mr-body" ] || rc=1
check "TR9 tr-hostile: a hostile summary does not stop the publish (exit $rcz)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ -f "$aux/mr-body" ] && [ "$(grep -c '^````$' "$aux/mr-body")" -eq 2 ] && ! grep -q "\`\`\`.*\`\`\`" "$aux/mr-body" || rc=1
check "TR9 tr-hostile: the description's one fence is closed only by the report's own end (no line of the summary can close it)" "$rc"
rc=0; [ -f "$aux/mr-body" ] && ! LC_ALL=C grep -q "$(printf '\033')" "$aux/mr-body" && ! grep -q "$(printf '\342\200\256')" "$aux/mr-body" || rc=1
check "TR9 tr-hostile: no escape or bidi control survives into the description" "$rc"
rc=0; [ -f "$aux/mr-body" ] && awk '$0 == "````" { f = !f; next } !f && ($0 ~ /^\// || $0 ~ /@everyone/ || $0 ~ /Closes/) { bad = 1 } END { exit bad }' "$aux/mr-body" || rc=1
check "TR9 tr-hostile: the quick action, the mention and the closing keyword stay inside the fence" "$rc"

# #192: the 404 page is written by pages.mjs from the catalogues like the language pages. In a translation whose German
# catalogue holds the page's two keys (here every key of en.json, kept in English), the branch carries 404.html with a
# German section and assets/notfound/words.json listing German, and the gate allows both paths (the job still exits 0).
run_tr "$out" tr-ok dev schedule
rcz=$rc
rc=0; [ "$rcz" -eq 0 ] && [ -n "$trbranch" ] || rc=1
check "TR10 translations on dev: the 404 scenario's publish exits 0 and makes its branch (exit $rcz)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ -n "$trbranch" ] && "$realgit" diff --name-only "$basecommit" "$trbranch" | grep -qx '404.html' || rc=1
check "TR10 the branch changes 404.html (staged after pages.mjs runs, and allowed)" "$rc"
rc=0; [ -n "$trbranch" ] && "$realgit" diff --name-only "$basecommit" "$trbranch" | grep -qx 'assets/notfound/words.json' || rc=1
check "TR10 the branch changes assets/notfound/words.json (staged, and allowed)" "$rc"
rc=0; [ -n "$trbranch" ] && "$realgit" show "$trbranch:404.html" | grep -q '<section[^>]* id="de"' || rc=1
check "TR10 404.html on the branch has the German section" "$rc"
rc=0; [ -n "$trbranch" ] && "$realgit" show "$trbranch:assets/notfound/words.json" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if list(d)[:2]==["en","de"] else 1)' || rc=1
check "TR10 words.json on the branch lists English, then German" "$rc"

# #199 ALL-S1: the 404 page is written from the artifact's state files too, not the base commit's. The base's state for
# German keeps no 404 text; the artifact's keeps both (the catalogue holds them in English), so pages.mjs leaves German out:
# the staged 404.html has no German section and words.json has no German entry, as `node tools/pages.mjs --check` wants.
run_tr "$out" tr-keep404 dev schedule
rcz=$rc
rc=0; [ "$rcz" -eq 0 ] && [ -n "$trbranch" ] || rc=1
check "TR11 translations on dev: the tr-keep404 publish exits 0 and makes its branch (exit $rcz)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ -n "$trbranch" ] && ! "$realgit" show "$trbranch:404.html" | grep -q '<section[^>]* id="de"' || rc=1
check "TR11 404.html on the branch has no German section when the artifact's state keeps the 404 text" "$rc"
rc=0; [ -n "$trbranch" ] && "$realgit" show "$trbranch:assets/notfound/words.json" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if "en" in d and "de" not in d else 1)' || rc=1
check "TR11 words.json on the branch leaves German out when the artifact's state keeps the 404 text" "$rc"
rc=0; if [ -n "$trbranch" ]; then rm -rf "$tmp/tr11" && mkdir "$tmp/tr11" && "$realgit" archive "$trbranch" | tar -x -C "$tmp/tr11" && (cd "$tmp/tr11" && node tools/pages.mjs --check >/dev/null 2>&1) || rc=1; else rc=1; fi
check "TR11 the branch's tree passes node tools/pages.mjs --check" "$rc"

# #135 (amendments 5 and 6): publish_docs watches how far the German has fallen behind the English, from the page's own
# stamp and the clock ($LAG_NOW when set), with no git history: the checkout is one commit, as the job's clone is.
# Behind: the page is stamped before the English's generated. Stalled: behind, and the English changed 36 hours ago or
# more. A page behind but not stalled is a line in the job log; a stalled one goes in the issue's body ("Translations"
# block) and reopens the issue. A dry run prints the body. The page here is stamped a day before the English.
lagbody() { grep '^   | ' "$out"; }
lag_case() { # lag_case <id> <page hours> <now hours> <scenario> -- runs the dry run; the checks follow
  dry=1; lag=$2; lagnow=$3
  run_push "$out" "$4"
  rcx=$rc
  dry=; lag=; lagnow=
}
lag_case LAG0 -24 24 warn-none
rc=0; [ "$rcx" -eq 0 ] && grep -q 'DRY_RUN: would rewrite the warnings issue' "$out" || rc=1
check "LAG0 a dry run with a page behind exits 0 and reports the warnings issue (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; [ "$("$realgit" rev-list --count HEAD)" -eq 1 ] || rc=1
check "LAG0 the fixture is one commit (no history to count imports with)" "$rc"
rc=0; ! lagbody | grep -q -e "$slug" -e 'ranslations' || rc=1
check "LAG1 a page a day behind, the English changed 24 hours ago (behind, not stalled): nothing in the warnings issue's body" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; grep -v '^   | ' "$out" | grep -q "$slug.*behind\|behind.*$slug" || rc=1
check "LAG2 the same page is a line in the job log, naming it" "$rc"
rc=0; ! grep -q 'could not read the translations' "$out" || rc=1
check "LAG2 and the lag step did not fail" "$rc"

lag_case LAG3 -24 35 warn-none
rc=0; [ "$rcx" -eq 0 ] && ! lagbody | grep -q -e "$slug" -e 'ranslations' || rc=1
check "LAG3 35 hours after the English changed is not yet stalled: nothing in the body (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
lag_case LAG4 -24 36 warn-none
rc=0; [ "$rcx" -eq 0 ] && lagbody | grep -q "de/$slug" && lagbody | grep -q '36 hours' || rc=1
check "LAG4 36 hours after (LAG_STALE_HOURS): the body names de/$slug and the 36 hours (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

lag_case LAG5 -24 48 warn-none
rc=0; [ "$rcx" -eq 0 ] && lagbody | grep -qi 'translations' && lagbody | grep -q "de/$slug" && lagbody | grep -q '48 hours' || rc=1
check "LAG5 48 hours after: the body has a Translations block that names de/$slug and the 48 hours (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; lagbody | grep -q 'no translation has landed' || rc=1
check "LAG5 the block says no translation has landed" "$rc"
rc=0; lagbody | grep -q '^   | none$' && rc=1
check "LAG5 and the body no longer says none" "$rc"

lag_case LAG6 0 400 warn-none
rc=0; [ "$rcx" -eq 0 ] && ! lagbody | grep -q -e "$slug" -e 'ranslations' && ! grep -v '^   | ' "$out" | grep -q "$slug" && lagbody | grep -q '^   | none$' || rc=1
check "LAG6 a page stamped the same as the English, 400 hours on: nothing (English that has not changed is never stale; exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

lagold=1
lag_case LAG7 -24 "" warn-none
lagold=
rc=0; [ "$rcx" -eq 0 ] && ! grep -q 'could not read the translations' "$out" && lagbody | grep -q "de/$slug" || rc=1
check "LAG7 LAG_NOW not set: the clock is used, no error, and the English (changed long ago) is stalled: the body names de/$slug (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"

lag_case LAG8 -24 48 warn-closednone
rc=0; [ "$rcx" -eq 0 ] && grep -q 'DRY_RUN: would rewrite the warnings issue #5 and reopen it' "$out" || rc=1
check "LAG8 a stalled page reopens a closed warnings issue although the import had no warnings (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
lag_case LAG9 -24 24 warn-closednone
rc=0; [ "$rcx" -eq 0 ] && ! grep -q 'and reopen it' "$out" || rc=1
check "LAG9 a page behind but not stalled does not reopen it (exit $rcx)" "$rc"

# fix review 8: a LAG_NOW that is not a date in the format of generated (here a date without a time, which a looser parser
# takes) is not honoured, by this side as by the lint's (docs-i18n-shape.mjs): the log says the clock is used, and the clock
# decides. Honoured, the year 2000 would put the English in the future and the page would not be stalled.
lagraw=2000-01-01
lagold=1
lag_case LAGB -24 "" warn-none
lagold=
lagraw=
rc=0; [ "$rcx" -eq 0 ] && grep -q 'LAG_NOW' "$out" && grep -i 'LAG_NOW' "$out" | grep -qi 'clock' || rc=1
check "LAGB a LAG_NOW that is not in the format of generated: the log says the clock is used (exit $rcx)" "$rc"
[ "$rc" -eq 0 ] || sed 's/^/     /' "$out"
rc=0; lagbody | grep -q "de/$slug" || rc=1
check "LAGB and the page is judged by the clock (stalled), not by the bad value" "$rc"

# the docs mode is as it was: dev only, schedule only
pinned "in docs mode on batch-b" "$tmp" "CI_COMMIT_BRANCH is not dev" CI_COMMIT_BRANCH=batch-b
pinned "in docs mode from a web pipeline" "$tmp" "CI_PIPELINE_SOURCE is not schedule" CI_PIPELINE_SOURCE=web

reset_tree
rm -f "$out"
exit "$failed"
