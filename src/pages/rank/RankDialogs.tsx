import React, { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  createMember,
  getRankApiErrorMessage,
  getSetupInfo,
  verifyMemberIdentity,
} from '@/api/rank';
import { ModalDialog } from '@/components/Modal';
import type { CreateMemberResponse, SetupInfo } from '@shared/api.interface';
import { IDENTITY_STORAGE_KEY } from './rank-identity';
import { buildPublicShareUrl, copyShareUrl } from './rank-utils';

export type RankModal = 'join' | 'connect' | 'rules' | 'recover' | null;
export type RankIdentity = CreateMemberResponse;

const isMobileBrowser = (): boolean =>
  typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

const quoteForShell = (value: string): string => `'${value.split("'").join("'\\''")}'`;
const quoteForPowerShell = (value: string): string => `'${value.split("'").join("''")}'`;

interface ModalShellProps {
  title: string;
  eyebrow: string;
  description: string;
  children: React.ReactNode;
  onClose: () => void;
}

const ModalShell: React.FC<ModalShellProps> = ({
  title,
  eyebrow,
  description,
  children,
  onClose,
}) => (
  <ModalDialog onClose={onClose} className="modal rank-dialog">
    <p className="modal-eyebrow">{eyebrow}</p>
    <h2>{title}</h2>
    <p className="modal-lead">{description}</p>
    {children}
  </ModalDialog>
);

const MobileSetupGuide: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const computerUrl = buildPublicShareUrl('/?join=1&from=mobile-handoff');

  const copyComputerUrl = async () => {
    setCopyError('');
    if (await copyShareUrl(computerUrl)) {
      setCopied(true);
      return;
    }
    setCopyError(`自动复制失败，请长按复制这个地址：${computerUrl}`);
  };

  return (
    <ModalShell
      title="请在电脑完成一次接入"
      eyebrow="手机访问 · 安全接入引导"
      description="采集器读取的是电脑里的本地 AI 使用日志，因此第一次接入必须在电脑完成。这个公开地址不含私钥，可以安全发给自己的电脑。"
      onClose={onClose}
    >
      <div className="mobile-setup-guide">
        <ol className="install-steps">
          <li>复制下方公开地址</li>
          <li>发到电脑或在电脑打开</li>
          <li>按页面提示运行一次终端命令</li>
        </ol>
        <button className="primary-button full" type="button" onClick={() => void copyComputerUrl()}>
          {copied ? '电脑接入地址已复制' : '复制电脑接入地址'}
        </button>
        {copyError && <p className="form-error" role="alert">{copyError}</p>}
        <p className="credential-warning">二维码和公开链接永远不会包含你的上报私钥。</p>
      </div>
    </ModalShell>
  );
};

function useSetupConfig(): { setup: SetupInfo | null; loading: boolean; error: string } {
  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    getSetupInfo({ signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setSetup(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(getRankApiErrorMessage(err, '正在读取接入配置失败，请重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  return { setup, loading, error };
}

interface JoinModalProps {
  onClose: () => void;
  onJoined: (identity: RankIdentity, mode?: 'created' | 'imported', needsMigration?: boolean) => void;
}

export const JoinModal: React.FC<JoinModalProps> = ({ onClose, onJoined }) => {
  const [tab, setTab] = useState<'create' | 'import'>('create');
  const [displayName, setDisplayName] = useState('');
  const [manifesto, setManifesto] = useState('');
  const [importJson, setImportJson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (isMobileBrowser() && tab === 'create') {
    return (
      <ModalShell
        title="加入榜单或导入身份"
        eyebrow="01 · 手机访问"
        description="首次接入采集器需在电脑完成；若已有旧站身份备份，可在此直接导入用于发帖与评论。"
        onClose={onClose}
      >
        <div className="system-tabs" role="tablist">
          <button type="button" className="active" onClick={() => setTab('create')}>电脑接入引导</button>
          <button type="button" onClick={() => { setTab('import'); setError(''); }}>导入已有身份</button>
        </div>
        <MobileSetupGuideInline />
      </ModalShell>
    );
  }

  const submitCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const identity = await createMember({
        displayName: displayName.trim(),
        manifesto: manifesto.trim() || undefined,
      });
      onJoined(identity, 'created');
    } catch (caught) {
      setError(getRankApiErrorMessage(caught, '加入失败，请稍后重试'));
      setBusy(false);
    }
  };

  const submitImport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      let parsed: Partial<RankIdentity>;
      try {
        parsed = JSON.parse(importJson.trim()) as Partial<RankIdentity>;
      } catch {
        throw new Error('身份备份格式不正确，请复制完整的 JSON 内容');
      }
      if (!parsed.memberId || !parsed.apiKey || typeof parsed.memberId !== 'string' || typeof parsed.apiKey !== 'string') {
        throw new Error('身份备份缺少 memberId 或 apiKey');
      }
      const verified = await verifyMemberIdentity(parsed.memberId.trim(), parsed.apiKey.trim());
      onJoined(
        {
          memberId: verified.memberId,
          displayName: verified.displayName,
          manifesto: verified.manifesto,
          apiKey: parsed.apiKey.trim(),
        },
        'imported',
        Boolean(verified.needsMigration),
      );
    } catch (caught) {
      setError(getRankApiErrorMessage(caught, '身份验证失败，请检查备份内容'));
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={tab === 'create' ? '在榜上留个名字' : '导入原账户身份'}
      eyebrow={tab === 'create' ? '01 · 生成专属接入命令' : '01 · 老用户身份恢复'}
      description={
        tab === 'create'
          ? '不问你来自哪里。创建身份后，在电脑运行一次命令，以后由采集器自动更新。'
          : '老用户的历史统计与私钥均已迁移。粘贴原站保存的身份备份（JSON），即可继续发帖、评论与同步设备。'
      }
      onClose={onClose}
    >
      <div className="system-tabs" role="tablist" aria-label="加入方式">
        <button
          type="button"
          className={tab === 'create' ? 'active' : ''}
          aria-selected={tab === 'create'}
          onClick={() => { setTab('create'); setError(''); }}
        >
          首次上榜
        </button>
        <button
          type="button"
          className={tab === 'import' ? 'active' : ''}
          aria-selected={tab === 'import'}
          onClick={() => { setTab('import'); setError(''); }}
        >
          导入已有身份
        </button>
      </div>

      {tab === 'create' ? (
        <form onSubmit={(e) => void submitCreate(e)} className="form-grid">
          <div className="field-group">
            <label htmlFor="rank-display-name">你的榜单昵称</label>
            <input
              id="rank-display-name"
              name="displayName"
              required
              minLength={2}
              maxLength={20}
              placeholder="例如：瓯江边的 Builder"
              autoFocus
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </div>
          <div className="field-group">
            <label htmlFor="rank-manifesto">
              一句话签名 <em>选填</em>
            </label>
            <input
              id="rank-manifesto"
              name="manifesto"
              maxLength={48}
              placeholder="例如：让 AI 多干活，让人多生活"
              value={manifesto}
              onChange={(event) => setManifesto(event.target.value)}
            />
          </div>
          <div className="form-note">
            <b>关于身份凭证</b>
            <p>系统会生成一枚专属私钥，仅用于鉴权自动上报与社区发言。我们不需要手机号、微信或地区信息。</p>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button full" disabled={busy} type="submit">
            {busy ? '正在创建…' : '生成我的自动接入命令'}
            <span aria-hidden="true">→</span>
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => void submitImport(e)} className="form-grid">
          <div className="field-group">
            <label htmlFor="rank-import-json">身份备份（JSON）</label>
            <textarea
              id="rank-import-json"
              name="identity"
              rows={4}
              required
              placeholder='{"memberId":"…","displayName":"…","manifesto":"…","apiKey":"…"}'
              value={importJson}
              onChange={(event) => setImportJson(event.target.value)}
            />
          </div>
          <div className="form-note">
            <b>如何从原站读取备份？</b>
            <p>
              如果没有提前保存，可在原站控制台运行：
              <code>localStorage.getItem(&apos;{IDENTITY_STORAGE_KEY}&apos;)</code>，再将结果完整粘贴到上方。
            </p>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button full" disabled={busy} type="submit">
            {busy ? '正在验证…' : '验证并导入身份'}
            <span aria-hidden="true">→</span>
          </button>
        </form>
      )}
    </ModalShell>
  );
};

const MobileSetupGuideInline: React.FC = () => {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const computerUrl = buildPublicShareUrl('/?join=1&from=mobile-handoff');

  const copyComputerUrl = async () => {
    setCopyError('');
    if (await copyShareUrl(computerUrl)) {
      setCopied(true);
      return;
    }
    setCopyError(`自动复制失败，请长按复制：${computerUrl}`);
  };

  return (
    <div className="mobile-setup-guide">
      <ol className="install-steps">
        <li>复制下方公开地址</li>
        <li>发到电脑或在电脑打开</li>
        <li>按页面提示运行一次终端命令</li>
      </ol>
      <button className="primary-button full" type="button" onClick={() => void copyComputerUrl()}>
        {copied ? '电脑接入地址已复制' : '复制电脑接入地址'}
      </button>
      {copyError && <p className="form-error" role="alert">{copyError}</p>}
      <p className="credential-warning">二维码和公开链接永远不会包含你的上报私钥。</p>
    </div>
  );
};

interface ConnectModalProps {
  identity: RankIdentity;
  onClose: () => void;
  onLogout?: () => void;
}

export const ConnectModal: React.FC<ConnectModalProps> = ({ identity, onClose, onLogout }) => {
  const [system, setSystem] = useState<'mac' | 'windows'>('mac');
  const [copied, setCopied] = useState(false);
  const [backupCopied, setBackupCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const { setup, loading, error } = useSetupConfig();
  const mobile = isMobileBrowser();

  const commands = useMemo((): { mac: string; windows: string } => {
    if (!setup) return { mac: '', windows: '' };
    const serverUrl = setup.server.replace(/\/$/, '');
    const assetBaseUrl = setup.assets.replace(/\/$/, '');
    const macInstallerUrl = `${assetBaseUrl}/install.sh`;
    const windowsInstallerUrl = `${assetBaseUrl}/install.ps1`;
    const mac = [
      `curl -fsSL ${quoteForShell(macInstallerUrl)} | bash -s --`,
      `--server ${quoteForShell(serverUrl)}`,
      `--asset-base ${quoteForShell(assetBaseUrl)}`,
      `--member-id ${quoteForShell(identity.memberId)}`,
      `--api-key ${quoteForShell(identity.apiKey)}`,
      `--gateway-key ${quoteForShell(setup.gatewayKey)}`,
    ].join(' ');
    const windows = [
      '$p="$env:TEMP\\wzrank-install.ps1";',
      `iwr ${quoteForPowerShell(windowsInstallerUrl)} -OutFile $p;`,
      '& $p',
      `-Server ${quoteForPowerShell(serverUrl)}`,
      `-AssetBaseUrl ${quoteForPowerShell(assetBaseUrl)}`,
      `-MemberId ${quoteForPowerShell(identity.memberId)}`,
      `-ApiKey ${quoteForPowerShell(identity.apiKey)}`,
      `-GatewayKey ${quoteForPowerShell(setup.gatewayKey)}`,
    ].join(' ');
    return { mac, windows };
  }, [identity.apiKey, identity.memberId, setup]);

  const command = commands[system];

  const copy = async () => {
    if (!command) return;
    setCopyError('');
    if (await copyShareUrl(command)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      return;
    }
    setCopyError('自动复制失败，请手动选中上方命令复制');
  };

  const copyBackup = async () => {
    if (await copyShareUrl(JSON.stringify(identity))) {
      setBackupCopied(true);
      window.setTimeout(() => setBackupCopied(false), 1800);
    }
  };

  if (mobile) {
    return <MobileSetupGuide onClose={onClose} />;
  }

  return (
    <ModalShell
      title="运行一次，以后自动"
      eyebrow={`你好，${identity.displayName} · 专属接入`}
      description="选择这台电脑的系统，复制命令到终端运行。每 30 分钟自动同步本机现存的全部历史；每台使用电脑都需接入。"
      onClose={onClose}
    >
      <div className="system-tabs" aria-label="电脑系统">
        <button
          type="button"
          className={system === 'mac' ? 'active' : ''}
          aria-pressed={system === 'mac'}
          onClick={() => setSystem('mac')}
        >
          macOS / Linux
        </button>
        <button
          type="button"
          className={system === 'windows' ? 'active' : ''}
          aria-pressed={system === 'windows'}
          onClick={() => setSystem('windows')}
        >
          Windows
        </button>
      </div>
      <div className="command-box">
        <code>{loading ? '正在准备接入命令…' : error || command}</code>
        <button type="button" onClick={() => void copy()} disabled={!command}>
          {copied ? '已复制' : '复制命令'}
        </button>
      </div>
      {copyError && <p className="form-error" role="alert">{copyError}</p>}
      <ol className="install-steps">
        <li>打开{system === 'mac' ? '终端 Terminal' : 'PowerShell'}</li>
        <li>粘贴并回车，等待出现“接入完成”</li>
        <li>回到榜单，稍等片刻即可看到排名</li>
      </ol>
      <div className="privacy-grid">
        <div>
          <b>只读取</b>
          <span>AI 工具日志中的时间、工具、模型和 Token 数字</span>
        </div>
        <div>
          <b>绝不上传</b>
          <span>代码、对话、提示词、文件名、项目名与路径</span>
        </div>
      </div>
      <details className="identity-backup-box">
        <summary>保存或切换我的身份备份</summary>
        <p>更换浏览器或重装系统时，可用下方备份恢复同一身份（请勿转发他人）。</p>
        <div className="identity-backup-actions">
          <button type="button" className="ghost-button compact-btn" onClick={() => void copyBackup()}>
            {backupCopied ? '已复制身份 JSON' : '复制身份备份'}
          </button>
          {onLogout && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                onLogout();
                onClose();
              }}
            >
              退出当前浏览器身份
            </button>
          )}
        </div>
      </details>
      <p className="credential-warning">专属命令含你的上报私钥，请勿转发或公开截图。</p>
    </ModalShell>
  );
};

export function PlatformSupport() {
  return (
    <details className="platform-support">
      <summary>可接入哪些 AI 工具？（已支持 20+ 主流工具）</summary>
      <p>同一台电脑只需接入一次，采集器会自动识别并汇总所有已安装工具的用量，排行榜筛选栏也会动态展示大家实际使用的工具。</p>
      <p><b>主力编程与智能体工具：</b>Codex、Claude Code、Antigravity、WorkBuddy、Cursor、OpenCode、Gemini CLI、Hermes、Pi（Oh My Pi）。</p>
      <p><b>扩展与 IDE 插件支持：</b>Qoder、OpenClaw、CodeBuddy、ZCode、Kimi、Qwen CLI、Grok CLI、Cline、Roo Code、Kilo Code、Kiro、Droid 等，并保留原始模型名。</p>
      <p>没有记录到本机的纯网页聊天和云端任务不会凭空计入；仅上报按天汇总的数量，不上传代码与对话。</p>
    </details>
  );
}

export const RulesModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <ModalShell
    title="统计规则 · 看懂这份榜单"
    eyebrow="规则与隐私"
    description="了解参与范围、统计口径、更新时间与采集器隐私边界。"
    onClose={onClose}
  >
    <div className="rules-copy">
      <h3>01 · 每个数字，都来自真实使用</h3>
      <p>
        采集器读取电脑上保留的 AI 工具日志，按天、工具与模型汇总。不上传代码、提示词、对话和本机路径。
        “温州”代表发起地与社群气质，所有地区的朋友都可以参与。
      </p>
      <h3>02 · 三种统计口径</h3>
      <PlatformSupport />
      <p>
        <b>含缓存</b>：输入 + 输出 + 缓存读取 + 缓存写入。<br />
        <b>不含缓存</b>：输入 + 输出。<br />
        <b>估算费用</b>：按模型分类公开单价计算参考值，不代表实时价格或实际支付账单。
      </p>
      <h3>03 · 时间与更新机制</h3>
      <p>
        按北京时间（Asia/Shanghai）自然日统计；近 3 / 7 / 30 天包含今天。
        电脑联网且采集任务正常运行时，每 30 分钟自动同步全部现存历史，只把按天汇总的 Token 数字发到榜单。
      </p>
      <h3>04 · 历史回补与多台设备</h3>
      <p>
        同一账户的多台设备用量通过独立设备 ID 汇总；同一设备的重复快照不会重复累加。
        已在本机删除且从未上传过的历史日志无法凭空补回。
      </p>
      <h3>05 · 瓯越航程与里程印</h3>
      <p>
        航程等级点数按不含缓存的直消计算，每日成长点设有上限；里程印按含缓存总量计算。
        可自定义挑战天数和每日直消目标，只和自己的节奏比较。
      </p>
      <h3>06 · 用量只是使用规模</h3>
      <p>
        缓存方式、工具和模型都会影响数字。榜单与交流广场仅供交流和自我激励，不代表能力、效率或作品质量，少消耗、做出好东西同样值得记录。
      </p>
    </div>
    <button className="primary-button full" type="button" onClick={onClose}>
      看懂了，去看榜
    </button>
  </ModalShell>
);

export const RecoveryModal: React.FC<{ onClose: () => void; promptAttempt?: number }> = ({
  onClose,
  promptAttempt,
}) => {
  const [system, setSystem] = useState<'mac' | 'windows'>('mac');
  const [message, setMessage] = useState('');
  const { setup, loading, error } = useSetupConfig();

  const command = useMemo(() => {
    if (!setup) return '';
    const server = setup.server.replace(/\/$/, '');
    const assetBase = setup.assets.replace(/\/$/, '');
    if (system === 'mac') {
      return [
        `curl -fsSL ${quoteForShell(`${assetBase}/install.sh`)} | bash -s --`,
        '--upgrade',
        `--server ${quoteForShell(server)}`,
        `--gateway-key ${quoteForShell(setup.gatewayKey)}`,
        `--asset-base ${quoteForShell(assetBase)}`,
      ].join(' ');
    }
    return [
      '$p="$env:TEMP\\wzrank-install.ps1";',
      `iwr ${quoteForPowerShell(`${assetBase}/install.ps1`)} -OutFile $p;`,
      '& $p -Upgrade',
      `-Server ${quoteForPowerShell(server)}`,
      `-GatewayKey ${quoteForPowerShell(setup.gatewayKey)}`,
      `-AssetBaseUrl ${quoteForPowerShell(assetBase)}`,
    ].join(' ');
  }, [setup, system]);

  const copy = async () => {
    if (!command) return;
    if (await copyShareUrl(command)) {
      setMessage('恢复命令已复制');
    } else {
      setMessage('请手动选中命令复制');
    }
  };

  return (
    <ModalShell
      title="恢复历史 · 切换采集器到新站"
      eyebrow="已有用户 · 升级与迁移"
      onClose={onClose}
      description="在每台已接入过的电脑上运行一次。自动保留原账户与私钥，将上报目标升级到 shihanai.com/tokenrank，并立即补传本机保留的全部历史。"
    >
      {promptAttempt && (
        <p className="migration-prompt-badge" role="status">
          检测到你的电脑采集器还未切换到新站（第 {promptAttempt} / 3 次提醒 · 完成同步后不再提示）。
        </p>
      )}
      <div className="system-tabs" aria-label="恢复历史的电脑系统">
        <button type="button" className={system === 'mac' ? 'active' : ''} onClick={() => setSystem('mac')}>
          macOS / Linux
        </button>
        <button type="button" className={system === 'windows' ? 'active' : ''} onClick={() => setSystem('windows')}>
          Windows
        </button>
      </div>
      <div className="command-box">
        <code>{loading ? '正在生成升级命令…' : error || command}</code>
        <button type="button" onClick={() => void copy()} disabled={!command}>
          复制恢复命令
        </button>
      </div>
      {message && <p className="rules-hint" role="status">{message}</p>}
      <p className="rules-hint">
        等待终端显示“自动同步成功”，回到个人记录即可查看最新同步时间。无需重新注册。
      </p>
      <p className="rules-hint">
        尚未接入的新电脑，需要使用原账户的“专属接入命令”；本机已删除且从未上传的日志无法凭空补回。
      </p>
    </ModalShell>
  );
};
