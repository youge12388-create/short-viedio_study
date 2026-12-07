import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function detectDouyinCli() {
  const candidates = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'douyin-open-cli', 'bin', 'douyin-open-cli.exe'));
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, 'douyin-open-cli.exe'));
    candidates.push(path.join(dir, 'douyin-open-cli'));
  }

  const found = candidates.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });

  return {
    installed: Boolean(found),
    binaryPath: found || '',
    latestKnownOfficialVersion: '1.0.12',
    capabilitiesNote:
      '官方 v1.0.12 已撤回评论回复、投稿与全站搜索等约38项接口，仅保留自有作品只读查询。一期按您确认跳过评论模块，仅保留自有作品标题同步防撞车。',
    installCommandPowershell:
      '$installer = Join-Path $env:TEMP "douyin-open-cli-install.ps1"; Invoke-WebRequest -UseBasicParsing "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.ps1" -OutFile $installer; powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer -AddToPath',
  };
}

export async function syncOwnVideoTitles() {
  const status = detectDouyinCli();
  if (!status.installed) {
    return {
      ok: false,
      installed: false,
      titles: [],
      message: '本机未安装 douyin-open-cli（不影响选题扫描与脚本生成，已按独立模式运行）',
    };
  }

  try {
    const { stdout } = await execFileAsync(status.binaryPath, ['video', 'list', '--count', '10'], {
      timeout: 8000,
      windowsHide: true,
    });
    const lines = String(stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 6 && !l.startsWith('{') && !l.startsWith('---'));
    return {
      ok: true,
      installed: true,
      titles: lines.slice(0, 10),
      message: `已从 douyin-open-cli 只读同步 ${lines.slice(0, 10).length} 条作品记录`,
    };
  } catch (err) {
    return {
      ok: false,
      installed: true,
      titles: [],
      message: `已检测到 CLI 但未完成扫码登录或授权已过期（24小时有效）：${err.message}`,
    };
  }
}
