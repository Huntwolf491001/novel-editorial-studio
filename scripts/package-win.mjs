import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TMP_DIR = path.join(ROOT, 'data', 'tmp-build');
const RELEASE_DIR = path.join(ROOT, 'release');
const ASSETS_DIR = path.join(ROOT, 'assets');
const ICON_PATH = path.join(ASSETS_DIR, 'icon.ico');

function generateIcon() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const pyCode = `
from PIL import Image, ImageDraw
size = 256
img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([18, 18, 238, 238], radius=48, fill=(35, 31, 27, 255), outline=(200, 85, 61, 255), width=10)
for y, x2 in [(78, 168), (112, 152), (146, 130), (180, 114)]:
    d.line([(62, y), (x2, y)], fill=(238, 232, 221, 255), width=12)
d.polygon([(186, 66), (206, 86), (138, 154), (110, 164), (120, 136)], fill=(200, 85, 61, 255), outline=(250, 248, 244, 255))
d.ellipse([172, 166, 200, 194], fill=(74, 139, 111, 255))
img.save(r"${ICON_PATH}", format="ICO", sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])
print("ICON_OK")
`;
  execFileSync('python', ['-c', pyCode], { stdio: 'inherit' });
}

async function main() {
  console.log('1/4 生成 Windows 应用图标...');
  generateIcon();

  console.log('2/4 构建前端 (desktop + mcp)...');
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const buildEnv = { ...process.env, TEMP: TMP_DIR, TMP: TMP_DIR };
  execFileSync('npm.cmd', ['run', 'build:desktop'], { cwd: ROOT, env: buildEnv, stdio: 'inherit', shell: true });
  execFileSync('npm.cmd', ['run', 'build:mcp'], { cwd: ROOT, env: buildEnv, stdio: 'inherit', shell: true });

  console.log('3/4 使用 @electron/packager 打包绿色版桌面应用...');
  const appName = '墨枢小说编审';
  const outPaths = await packager({
    dir: ROOT,
    name: appName,
    executableName: appName,
    platform: 'win32',
    arch: 'x64',
    out: RELEASE_DIR,
    overwrite: true,
    icon: ICON_PATH,
    asar: false,
    ignore: [
      /^\/release($|\/)/,
      /^\/src($|\/)/,
      /^\/tests($|\/)/,
      /^\/data($|\/)/,
      /^\/\.git($|\/)/,
      /^\/dist\/mcp($|\/)/,
      /^\/scripts($|\/)/,
      /\.ts$/,
      /\.tsx$/,
    ],
  });

  const builtDir = outPaths[0];
  const finalDir = path.join(RELEASE_DIR, appName);

  console.log('4/4 封装免参数启动器 (moshu-core.exe + 墨枢小说编审.exe)、无损同步至 release 并更新 GBK 启动脚本...');
  const rawExePath = path.join(builtDir, `${appName}.exe`);
  const coreExePath = path.join(builtDir, 'moshu-core.exe');
  if (fs.existsSync(coreExePath)) fs.rmSync(coreExePath, { force: true });
  fs.renameSync(rawExePath, coreExePath);

  const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  const launcherCs = path.join(ROOT, 'scripts', 'launcher.cs');
  execFileSync(
    cscPath,
    [
      '/nologo',
      '/optimize+',
      '/target:winexe',
      `/win32icon:${ICON_PATH}`,
      `/out:${rawExePath}`,
      launcherCs,
    ],
    { stdio: 'inherit' }
  );

  if (builtDir !== finalDir) {
    if (fs.existsSync(finalDir)) {
      const rc = spawnSync(
        'robocopy',
        [builtDir, finalDir, '/MIR', '/XD', 'user-data', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS'],
        { stdio: 'inherit' }
      );
      if (typeof rc.status === 'number' && rc.status >= 8) {
        throw new Error(`robocopy 同步失败（exit ${rc.status}）。请先关闭正在运行的 墨枢小说编审.exe 后重试。`);
      }
      fs.rmSync(builtDir, { recursive: true, force: true });
    } else {
      fs.renameSync(builtDir, finalDir);
    }
  }

  const batLines = [
    '@echo off',
    'chcp 936 >nul',
    'cd /d "%~dp0"',
    'if exist "release\\墨枢小说编审\\墨枢小说编审.exe" (',
    '  start "" "%~dp0release\\墨枢小说编审\\墨枢小说编审.exe"',
    ') else (',
    '  start "" "%~dp0node_modules\\electron\\dist\\electron.exe" --no-sandbox --disable-gpu .',
    ')',
    '',
  ];
  const pyBat = `
import pathlib
lines = ${JSON.stringify(batLines)}
p = pathlib.Path(r"${path.join(ROOT, '启动小说编审编辑器.bat')}")
p.write_bytes("\\r\\n".join(lines).encode("gbk"))
print("BAT_OK")
`;
  execFileSync('python', ['-c', pyBat], { stdio: 'inherit' });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });

  const exePath = path.join(finalDir, `${appName}.exe`);
  console.log(`打包完成！独立应用位于：${exePath}`);

  // Optional external mirror directory (configured via env NOVEL_STUDIO_MIRROR_DIR or ignored .studio-deploy.local.json)
  let externalMirror = process.env.NOVEL_STUDIO_MIRROR_DIR || '';
  if (!externalMirror) {
    const localDeployPath = path.join(ROOT, '.studio-deploy.local.json');
    if (fs.existsSync(localDeployPath)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(localDeployPath, 'utf-8'));
        if (typeof cfg?.mirrorDir === 'string') externalMirror = cfg.mirrorDir.trim();
      } catch {
        // ignore invalid local config
      }
    }
  }
  if (externalMirror && fs.existsSync(externalMirror)) {
    console.log(`正在无损同步更新外部运行目录：${externalMirror}（保留 user-data，不复制低完整性标签）...`);
    const rcMirror = spawnSync(
      'robocopy',
      [finalDir, externalMirror, '/MIR', '/XD', 'user-data', '/COPY:DAT', '/R:2', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS'],
      { stdio: 'inherit' }
    );
    if (typeof rcMirror.status === 'number' && rcMirror.status >= 8) {
      console.warn(`⚠️ 外部运行目录同步未完成（robocopy exit ${rcMirror.status}）。可能正在运行 ${externalMirror}\\${appName}.exe，请关闭后重新运行或手动复制。`);
    } else {
      console.log(`外部运行目录已同步更新：${externalMirror}\\${appName}.exe`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
