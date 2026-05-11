
import express from 'express';
import { query } from '@anthropic-ai/claude-agent-sdk';
import fs from 'fs';
import path from 'path';

const app = express();
app.use(express.json());

const PROJECT_DIR = '/home/user/app';

// Store agent session ID for multi-turn
let agentSessionId = null;

// Track the app name for this session (used by deploy)
let sessionRepoName = null;

// ── Dev Server Management ──

async function isDevServerReady() {
  try {
    const res = await fetch('http://localhost:3000', {
      signal: AbortSignal.timeout(3000),
    });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

async function ensureDevServer(res) {
  const alreadyUp = await isDevServerReady();
  if (alreadyUp) {
    res.write('data: ' + JSON.stringify({
      type: 'dev_server_ready',
      message: 'Dev server already running'
    }) + '\n\n');
    return true;
  }

  // Send status update
  res.write('data: ' + JSON.stringify({
    type: 'dev_server_status',
    ready: false,
    message: 'Starting dev server...'
  }) + '\n\n');

  // Kill any stale process on port 3000
  const { exec } = await import('child_process');
  try {
    const { stdout } = await new Promise((resolve) => {
      exec('fuser -k 3000/tcp 2>/dev/null || true', { shell: true }, (err, stdout) => resolve({ stdout }));
    });
  } catch {}

  // Start dev server in background
  exec('cd /home/user/app && pnpm dev 2>&1', { shell: true });

  // Poll until ready (up to 90 seconds for first compile)
  for (let i = 0; i < 45; i++) {
    await new Promise(r => setTimeout(r, 2000));
    if (await isDevServerReady()) {
      res.write('data: ' + JSON.stringify({
        type: 'dev_server_ready',
        message: 'Dev server is ready'
      }) + '\n\n');
      return true;
    }
  }

  res.write('data: ' + JSON.stringify({
    type: 'dev_server_status',
    ready: false,
    message: 'Warning: Dev server may still be starting. Try refreshing preview.'
  }) + '\n\n');
  return false;
}

// ── Git commit helper (used by /prompt and /deploy) ──

async function gitCommit(prompt, repoName) {
  const { exec } = await import('child_process');
  const { promisify } = await import('util');
  const execAsync = promisify(exec);

  async function sh(cmd, opts = {}) {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd: PROJECT_DIR,
      maxBuffer: 16 * 1024 * 1024,
      ...opts,
    });
    return stdout.trim() + (stderr.trim() ? '\n' + stderr.trim() : '');
  }

  const gitDir = path.join(PROJECT_DIR, '.git');

  if (!sessionRepoName) {
    if (repoName) {
      sessionRepoName = repoName;
    } else {
      const timestamp = Date.now();
      const shortPrompt = prompt.slice(0, 30)
        .replace(/[^a-zA-Z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase() || 'app';
      sessionRepoName = 'ai-gen-' + shortPrompt + '-' + String(timestamp).slice(-6);
    }
  }

  if (!fs.existsSync(gitDir)) {
    await sh('git init -b main');
    fs.writeFileSync(path.join(PROJECT_DIR, '.gitignore'), [
      'node_modules/',
      '.next/',
      '.turbo/',
      'dist/',
      '*.log',
    ].join('\n') + '\n');
  }

  await sh('git config user.name "AI Code Gen"');
  await sh('git config user.email "ai-code-gen@bot.local"');
  await sh('git add -A');
  const commitMsg = prompt.slice(0, 120).replace(/"/g, '\\"').replace(/\n/g, ' ');
  try {
    await sh('git commit -m "AI: ' + commitMsg + '"');
  } catch {
    // No changes to commit is OK
  }
}

// ── System Prompt ──

const SYSTEM_PROMPT = `You are an expert React developer working on a Next.js 15 promotional landing page project.

PROJECT LOCATION: /home/user/app
This is a pre-built Next.js 15 project with Tailwind CSS and block components.

## Available Blocks

Import blocks from \`@/blocks\`:

\`\`\`tsx
import { Hero, BannerSection, CardSection, FaqSection, Heading, Text, ImageBlock, Button } from '@/blocks'
\`\`\`

### Block Components

| Component | Description | Key Props |
|-----------|-------------|-----------|
| Hero | Full-width hero section with CTA | heading, subheading, ctaText, ctaUrl, backgroundImage, backgroundColor |
| BannerSection | Image + text banner with button | heading, description, imageSrc, buttonText, buttonUrl |
| CardSection | Grid of feature cards | heading, cards: { title, description, imageSrc, iconSrc }[] |
| FaqSection | Accordion FAQ list | heading, questions: { question, answer }[] |
| Heading | Configurable heading (h1-h6) | text, level, color, align |
| Text | Paragraph text | text, color, size, align |
| ImageBlock | Responsive image | src, alt, rounded |
| Button | CTA button (primary/secondary/outline) | text, url, variant, size, fullWidth |

## Styling

- Tailwind CSS with a dark theme by default
- Color tokens: brand, text-primary, text-secondary, text-tertiary, layer-1 (darkest), layer-2, layer-3 (lightest)
- Utility: cx() from @/component/cx for class name composition
- Animations: animate-fade-in, animate-slide-up, animate-slide-down

## Rules

1. Always modify src/app/page.tsx as the main entry point
2. Use existing block components — compose them, customize their props
3. You can create new components in src/blocks/ if needed
4. Keep the dark theme aesthetic (use layer-* and text-* color tokens)
5. All blocks are client components ('use client')
6. A dev server is already running on port 3000 with HMR — DO NOT start another "pnpm dev" or any duplicate dev server (it will OOM the sandbox). Just edit files; HMR applies changes automatically.
`;

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Read file endpoint
app.get('/files', (req, res) => {
  const filePath = req.query.path || PROJECT_DIR;
  try {
    const stat = fs.statSync(filePath);
    if (stat.isFile()) {
      const content = fs.readFileSync(filePath, 'utf-8');
      res.json({ content, path: filePath });
    } else {
      res.status(400).json({ error: 'Not a file' });
    }
  } catch (err) {
    res.status(404).json({ error: 'File not found' });
  }
});

// List files endpoint (recursive)
app.get('/files/list', (req, res) => {
  const dirPath = req.query.path || PROJECT_DIR;

  function buildTree(dir, maxDepth = 4, depth = 0) {
    if (depth >= maxDepth) return [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries
        .filter(e => !e.name.startsWith('.') && e.name !== 'node_modules')
        .map(entry => {
          const fullPath = path.join(dir, entry.name);
          const node = {
            name: entry.name,
            path: fullPath,
            isDirectory: entry.isDirectory(),
          };
          if (entry.isDirectory()) {
            node.children = buildTree(fullPath, maxDepth, depth + 1);
          }
          return node;
        });
    } catch {
      return [];
    }
  }

  res.json({ files: buildTree(dirPath) });
});

// Check if dev server is responding
app.get('/dev-status', async (req, res) => {
  const ready = await isDevServerReady();
  res.json({ ready });
});

// Start dev server and stream progress
app.post('/start-dev', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  await ensureDevServer(res);
  res.end();
});

// Main prompt endpoint - streams SSE
app.post('/prompt', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // SSE keepalive: E2B edge proxy cuts idle HTTPS streams after ~100 s.
  // Send an SSE comment (ignored by clients) every 20 s while the agent is
  // mid-turn so the edge sees activity even during long Claude thinking pauses.
  const keepalive = setInterval(() => {
    try { res.write(': keepalive\n\n'); } catch {}
  }, 20_000);

  const { prompt, repoName } = req.body;

  try {
    const options = {
      allowedTools: ["Read", "Edit", "Write", "Bash", "Glob", "Grep"],
      permissionMode: "bypassPermissions",
      includePartialMessages: true,
      cwd: PROJECT_DIR,
      systemPrompt: SYSTEM_PROMPT,
      maxTurns: 50,
    };

    if (agentSessionId) {
      options.resume = agentSessionId;
    }

    const queryIterator = query({ prompt, options });

    for await (const message of queryIterator) {
      if (message.type === 'stream_event') {
        const event = message.event;

        // Stream text deltas
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
          res.write('data: ' + JSON.stringify({
            type: 'text_delta',
            text: event.delta.text
          }) + '\n\n');
        }

        // Tool use start
        if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
          res.write('data: ' + JSON.stringify({
            type: 'tool_use',
            name: event.content_block.name,
            input: ''
          }) + '\n\n');
        }
      } else if (message.type === 'assistant') {
        // Full assistant message - extract tool uses
        if (message.message?.content) {
          for (const block of message.message.content) {
            if (block.type === 'tool_use') {
              res.write('data: ' + JSON.stringify({
                type: 'tool_use',
                name: block.name,
                input: JSON.stringify(block.input, null, 2)
              }) + '\n\n');
            }
          }
        }
      } else if (message.type === 'result') {
        agentSessionId = message.session_id || null;
      }
    }

    // ── After agent finishes: ensure dev server is running ──
    await ensureDevServer(res);

    // ── Commit code locally in sandbox (no push to GitHub) ──
    try {
      await gitCommit(prompt, repoName);
    } catch (localCommitErr) {
      // Non-fatal: local commit failure does not block the flow
    }

    // Send final message_done with repoName for deploy button
    res.write('data: ' + JSON.stringify({
      type: 'message_done',
      sessionId: agentSessionId,
      repoName: sessionRepoName,
    }) + '\n\n');
  } catch (err) {
    res.write('data: ' + JSON.stringify({
      type: 'error',
      message: err.message || 'Agent error'
    }) + '\n\n');
  } finally {
    clearInterval(keepalive);
  }

  res.end();
});

// Deploy endpoint — create a dedicated GitHub repo for this app, push the
// sandbox project, install a Vercel deploy workflow, and let GitHub Actions
// publish it to its own Vercel project.
app.post('/deploy', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const emit = (event) => res.write('data: ' + JSON.stringify(event) + '\n\n');

  const { repoName } = req.body;
  const appName = (repoName || sessionRepoName || 'ai-gen-' + Date.now())
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  const githubToken = process.env.GITHUB_TOKEN;
  const vercelToken = process.env.VERCEL_TOKEN;

  if (!githubToken || !vercelToken) {
    emit({ type: 'deploy_status', phase: 'error', message: 'Missing GITHUB_TOKEN or VERCEL_TOKEN in sandbox env' });
    res.end();
    return;
  }

  const ghHeaders = {
    Authorization: 'Bearer ' + githubToken,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };

  try {
    const { exec } = await import('child_process');
    const { promisify } = await import('util');
    const execAsync = promisify(exec);
    const sh = async (cmd, opts = {}) => {
      const { stdout, stderr } = await execAsync(cmd, {
        maxBuffer: 16 * 1024 * 1024,
        cwd: PROJECT_DIR,
        ...opts,
      });
      return stdout.trim() + (stderr.trim() ? '\n' + stderr.trim() : '');
    };

    // Phase 1: Create the GitHub repo
    emit({ type: 'deploy_status', phase: 'create_repo', message: 'Creating GitHub repository ' + appName + '…' });
    const createRes = await fetch('https://api.github.com/user/repos', {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({
        name: appName,
        description: 'AI-generated app',
        private: false,
        auto_init: false,
      }),
    });
    if (!createRes.ok) {
      const text = await createRes.text();
      throw new Error('GitHub repo create failed (' + createRes.status + '): ' + text);
    }
    const repoData = await createRes.json();
    const repoFullName = repoData.full_name;
    const repoHtmlUrl = repoData.html_url;
    emit({ type: 'deploy_status', phase: 'create_repo', message: 'Repo created: ' + repoHtmlUrl, repo: repoHtmlUrl });

    // Phase 2: Set VERCEL_TOKEN as a repo variable so the workflow can deploy
    emit({ type: 'deploy_status', phase: 'secret', message: 'Configuring deploy credentials…' });
    const varRes = await fetch('https://api.github.com/repos/' + repoFullName + '/actions/variables', {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({ name: 'VERCEL_TOKEN', value: vercelToken }),
    });
    if (!varRes.ok && varRes.status !== 201 && varRes.status !== 422) {
      const text = await varRes.text();
      throw new Error('Failed to set VERCEL_TOKEN variable (' + varRes.status + '): ' + text);
    }

    // Phase 3: Write the deploy workflow file
    emit({ type: 'deploy_status', phase: 'workflow', message: 'Adding deploy workflow…' });
    const workflowsDir = path.join(PROJECT_DIR, '.github', 'workflows');
    fs.mkdirSync(workflowsDir, { recursive: true });
    const workflowContent = [
      'name: Deploy to Vercel',
      'on:',
      '  push:',
      '    branches: [main]',
      '  workflow_dispatch:',
      '',
      'jobs:',
      '  deploy:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '      - uses: actions/setup-node@v4',
      '        with:',
      '          node-version: 20',
      '      - run: npm install -g pnpm@10 vercel@latest',
      '      - name: Deploy to Vercel',
      '        run: vercel deploy --prod --yes --token=' + '${{ vars.VERCEL_TOKEN }}',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(workflowsDir, 'vercel-deploy.yml'), workflowContent);

    // Phase 4: Init git, commit, push to the new GitHub repo
    emit({ type: 'deploy_status', phase: 'push', message: 'Pushing code to GitHub…' });
    const gitignorePath = path.join(PROJECT_DIR, '.gitignore');
    if (!fs.existsSync(gitignorePath)) {
      fs.writeFileSync(gitignorePath, ['node_modules/', '.next/', '.turbo/', 'dist/', '*.log', '.vercel/'].join('\n') + '\n');
    }
    if (!fs.existsSync(path.join(PROJECT_DIR, '.git'))) {
      await sh('git init -b main');
    }
    await sh('git config user.name "AI Code Gen"');
    await sh('git config user.email "ai-code-gen@bot.local"');
    await sh('git add -A');
    try {
      await sh('git commit -m "Deploy: ' + appName + '"');
    } catch {
      // No changes to commit is OK
    }
    try { await sh('git remote remove origin'); } catch {}
    const authedUrl = 'https://x-access-token:' + githubToken + '@github.com/' + repoFullName + '.git';
    await sh('git remote add origin "' + authedUrl + '"');
    await sh('git branch -M main');
    await sh('git push -u origin main');

    // Phase 5: Wait for the deploy workflow to finish
    emit({ type: 'deploy_status', phase: 'workflow_run', message: 'Deploy workflow triggered, waiting for completion…' });
    const startedAt = Date.now();
    let workflowConclusion = null;
    while (Date.now() - startedAt < 300_000) {
      try {
        const runsRes = await fetch('https://api.github.com/repos/' + repoFullName + '/actions/runs?per_page=1', { headers: ghHeaders });
        if (runsRes.ok) {
          const runsData = await runsRes.json();
          const run = (runsData.workflow_runs || [])[0];
          if (run && run.status === 'completed') {
            workflowConclusion = run.conclusion;
            break;
          }
        }
      } catch {}
      await new Promise(r => setTimeout(r, 8_000));
    }

    if (workflowConclusion && workflowConclusion !== 'success') {
      emit({
        type: 'deploy_status',
        phase: 'error',
        message: 'Deploy workflow ended with status: ' + workflowConclusion + '. Check the Actions tab on ' + repoHtmlUrl,
        repo: repoHtmlUrl,
      });
      res.end();
      return;
    }

    const deployUrl = 'https://' + appName + '.vercel.app';
    emit({
      type: 'deploy_status',
      phase: 'done',
      message: workflowConclusion === 'success' ? 'Deployed!' : 'Pushed — deploy still running. URL will be available shortly.',
      url: deployUrl,
      repo: repoHtmlUrl,
      appName: appName,
    });
  } catch (err) {
    emit({
      type: 'deploy_status',
      phase: 'error',
      message: 'Deploy failed: ' + (err.message || 'Unknown error'),
    });
  }
  res.end();
});

const PORT = 3100;
app.listen(PORT, '0.0.0.0', () => {
  console.log('Agent server running on port ' + PORT);
});
