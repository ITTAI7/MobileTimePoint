// 把 gas/Code.gs 推上 Apps Script、更新 App 正在用的那個部署作業，再用 verify-gas.mjs 核對。
// 取代「手動貼進編輯器 → 管理部署作業 → 新版本」，不要再請使用者手動貼。
//
// 用法：node scripts/deploy-gas.mjs "版本說明"
//
// 需要：clasp（已全域安裝）用 tsungni.paul@gmail.com 登入（clasp show-authorized-user）。
// 這個 Apps Script 綁在試算表上，`clasp list` 列不出來，但用指令碼 ID 一樣能操作。
//
// _clasp/ 是 clasp 的工作資料夾（列在 .git/info/exclude，不進 git）：
//   程式碼.js       線上那個檔案的名字。推送前一律從 gas/Code.gs 複製過去，不要直接改它
//   .last_push.js   上次推送的內容。推送前先下載編輯器裡的程式跟它比，不同就停下來，免得蓋掉別人在編輯器的修改
// 結束碼：0 部署完成且核對一致／1 失敗或被擋下
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_ID = '18WybCQnDudE-V47xdBpE-MV252A_kZb1zdkiwoHraBFQy1P9YV9EylZ3';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const codePath = path.join(root, 'gas', 'Code.gs');
// clasp 拿 path.resolve() 跟 fs.realpath() 的「字串」比，不一樣就報「Content directory is a symlink」。
// 磁碟代號大小寫不同（VS Code 常給小寫的 d:\）也會被當成捷徑，所以先換成實際路徑再交給 clasp。
fs.mkdirSync(path.join(root, '_clasp'), { recursive: true });
const claspDir = fs.realpathSync.native(path.join(root, '_clasp'));
const remoteFile = path.join(claspDir, '程式碼.js');
const lastPushFile = path.join(claspDir, '.last_push.js');

function stop(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

// App 用的部署作業就是前端寫死的那個網址，不另外抄一份，免得兩邊對不上
const execUrl = (fs
  .readFileSync(path.join(root, 'src/utils/sheetData.ts'), 'utf8')
  .match(/DEFAULT_GAS_API_URL\s*=\s*'([^']+)'/) || [])[1];
const deploymentId = execUrl && (execUrl.match(/\/s\/([^/]+)\/exec/) || [])[1];
if (!deploymentId) stop('從 src/utils/sheetData.ts 找不到部署作業 ID（DEFAULT_GAS_API_URL）');

const description = (process.argv[2] || '').replace(/"/g, '').trim();
if (!description) stop('請寫版本說明，例如：node scripts/deploy-gas.mjs "v2.5.0 本週改成上週六到這週日"');

if (!fs.existsSync(codePath)) stop('找不到 gas/Code.gs');

/** clasp 在 Windows 是 .cmd，要經過殼層才叫得起來；含空白的參數自己加引號 */
function clasp(...args) {
  const quoted = args.map((a) => (/[\s&|<>^]/.test(a) ? `"${a}"` : a));
  try {
    return execFileSync('clasp', quoted, { cwd: claspDir, encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    stop(`clasp ${args[0]} 失敗：\n${(err.stdout || '') + (err.stderr || '') || err.message}`);
  }
}

// 換行與行尾空白不算差異（跟 verify-gas.mjs 的比法一致）
const normalize = (s) => s.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trimEnd();

/* ── 1. 下載編輯器裡現在的程式 ── */
if (!fs.existsSync(path.join(claspDir, '.clasp.json'))) {
  fs.mkdirSync(claspDir, { recursive: true });
  console.log('第一次使用：下載 Apps Script 專案到 _clasp/');
  clasp('clone', SCRIPT_ID);
} else {
  clasp('pull');
}
if (!fs.existsSync(remoteFile)) stop('下載下來的專案裡沒有「程式碼.js」，線上的檔名可能改了，先手動確認 _clasp/');

const local = fs.readFileSync(codePath, 'utf8');
const remote = fs.readFileSync(remoteFile, 'utf8');

if (!fs.existsSync(lastPushFile)) {
  stop(
    '沒有上次推送的紀錄（_clasp/.last_push.js），無法判斷編輯器裡有沒有別人的修改。\n' +
      '   先比對 _clasp/程式碼.js（編輯器現在的程式）和 gas/Code.gs，確定可以覆蓋後，\n' +
      '   把 _clasp/程式碼.js 複製成 _clasp/.last_push.js 再執行一次。'
  );
}
if (normalize(remote) !== normalize(fs.readFileSync(lastPushFile, 'utf8')) && normalize(remote) !== normalize(local)) {
  stop(
    '編輯器裡的程式跟上次推送的不一樣，有人直接在 Apps Script 編輯器改過。\n' +
      '   為了不蓋掉那些修改，這次不推送。先比對 _clasp/程式碼.js 和 gas/Code.gs，\n' +
      '   把要留的修改併進 gas/Code.gs，再把 _clasp/程式碼.js 複製成 _clasp/.last_push.js 後重跑。'
  );
}

const runVerify = () =>
  spawnSync(process.execPath, [path.join(root, 'scripts', 'verify-gas.mjs')], { stdio: 'inherit' }).status === 0;

/* ── 2. 推送（程式已經一樣就跳過；連部署都已經一致就直接結束，不多建版本） ── */
if (normalize(remote) === normalize(local)) {
  console.log('編輯器裡已經是 gas/Code.gs 這份，不用推送。先核對部署中的版本：');
  if (runVerify()) {
    fs.copyFileSync(codePath, lastPushFile);
    console.log('已經部署好了，不用再建新版本');
    process.exit(0);
  }
  console.log('編輯器已更新、但部署中的還是舊版本（只存檔沒部署），接著建立新版本並部署');
} else {
  fs.copyFileSync(codePath, remoteFile);
  clasp('push');
  console.log('已推送 gas/Code.gs');
}
fs.copyFileSync(codePath, lastPushFile);

/* ── 3. 建立新版本，更新 App 正在用的部署作業（不是新增，網址不變） ── */
const versionOut = clasp('create-version', description);
const version = (versionOut.match(/Created version (\d+)/) || [])[1];
if (!version) stop(`看不出建立了第幾版：\n${versionOut}`);
console.log(`已建立版本 ${version}`);

const redeployOut = clasp('update-deployment', deploymentId, '-V', version, '-d', description);
if (!redeployOut.includes(`@${version}`)) stop(`更新部署作業的結果看不懂：\n${redeployOut}`);
console.log(`App 用的部署作業已改成版本 ${version}`);

/* ── 4. 核對線上跑的就是這份 ── */
process.exit(runVerify() ? 0 : 1);
