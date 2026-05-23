import http from 'http';
import fs from 'fs';
import path from 'path';
import readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function ask(question) {
  return new Promise((resolve) => {
    rl.question(question, (answer) => resolve(answer.trim()));
  });
}

function fetchConfig(port) {
  return new Promise((resolve, reject) => {
    http.get(`http://localhost:${port}/api/config`, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { reject(new Error('无法解析服务器响应')); }
      });
    }).on('error', reject);
  });
}

function displayMenu(config) {
  console.clear();
  console.log('╔══════════════════════════════════════════╗');
  console.log('║       图像灰度化服务 - 限速配置工具       ║');
  console.log('╠══════════════════════════════════════════╣');
  console.log('║  当前配置:                               ║');
  console.log('║    端口:          ' + String(config.port).padEnd(22) + '║');
  console.log('║    请求限速:      ' + String(config.rateLimit + ' 次/' + (config.windowMs/1000) + '秒').padEnd(22) + '║');
  console.log('║    文件上限(MB):  ' + String(config.maxFileSizeMB).padEnd(22) + '║');
  console.log('║    带宽(KB/s):    ' + String(config.bandwidthKbps || '不限制').padEnd(22) + '║');
  console.log('╠══════════════════════════════════════════╣');
  console.log('║  1. 修改请求限速 (每分钟最大次数)         ║');
  console.log('║  2. 修改时间窗口 (毫秒)                   ║');
  console.log('║  3. 修改文件大小上限 (MB)                 ║');
  console.log('║  4. 修改上传带宽限制 (KB/s, 0=不限)      ║');
  console.log('║  5. 修改端口号                            ║');
  console.log('║  6. 一键推荐配置 (生产环境)               ║');
  console.log('║  7. 一键推荐配置 (开发环境)               ║');
  console.log('║  8. 刷新                                  ║');
  console.log('║  0. 退出                                  ║');
  console.log('╚══════════════════════════════════════════╝');
}

const presets = {
  production: { rateLimit: 30, windowMs: 60_000, maxFileSize: 5, bandwidthKbps: 256 },
  development: { rateLimit: 600, windowMs: 60_000, maxFileSize: 50, bandwidthKbps: 0 },
  test: { rateLimit: 5, windowMs: 10_000, maxFileSize: 2, bandwidthKbps: 128 },
};

async function interactiveMode(serverPort) {
  let config;
  try {
    config = await fetchConfig(serverPort);
  } catch {
    console.log('\n⚠  无法连接到服务器，请先启动服务器。');
    console.log('   启动命令: node index.js --help\n');
    rl.close();
    return;
  }

  while (true) {
    displayMenu(config);
    const choice = await ask('\n请选择操作: ');

    switch (choice) {
      case '1': {
        const val = await ask('输入每分钟最大请求次数: ');
        if (val && !isNaN(val)) {
          console.log(`\n✓ 请重启服务器: node index.js --rate-limit ${val}`);
        }
        break;
      }
      case '2': {
        const val = await ask('输入时间窗口(毫秒): ');
        if (val && !isNaN(val)) {
          console.log(`\n✓ 请重启服务器: node index.js --window-ms ${val}`);
        }
        break;
      }
      case '3': {
        const val = await ask('输入最大文件大小(MB): ');
        if (val && !isNaN(val)) {
          console.log(`\n✓ 请重启服务器: node index.js --max-file-size ${val}`);
        }
        break;
      }
      case '4': {
        const val = await ask('输入上传带宽限制(KB/s, 0=不限): ');
        if (val && !isNaN(val)) {
          console.log(`\n✓ 请重启服务器: node index.js --bandwidth-kbps ${val}`);
        }
        break;
      }
      case '5': {
        const val = await ask('输入端口号: ');
        if (val && !isNaN(val)) {
          console.log(`\n✓ 请重启服务器: node index.js --port ${val}`);
        }
        break;
      }
      case '6': {
        const p = presets.production;
        console.log(`\n✓ 生产环境配置: node index.js --rate-limit ${p.rateLimit} --window-ms ${p.windowMs} --max-file-size ${p.maxFileSize} --bandwidth-kbps ${p.bandwidthKbps}`);
        break;
      }
      case '7': {
        const p = presets.development;
        console.log(`\n✓ 开发环境配置: node index.js --rate-limit ${p.rateLimit} --window-ms ${p.windowMs} --max-file-size ${p.maxFileSize} --bandwidth-kbps ${p.bandwidthKbps}`);
        break;
      }
      case '8':
        try { config = await fetchConfig(serverPort); } catch { console.log('刷新失败'); }
        continue;
      case '0':
        rl.close();
        return;
    }
    await ask('\n按回车继续...');
  }
}

function printHelp() {
  console.log(`
  图像灰度化 - 限速配置工具

  用法:
    node cli.js                      交互式配置菜单
    node cli.js --port <端口>        指定服务器端口 (默认: 3000)
    node cli.js --help               显示帮助信息

  服务器启动选项:
    --port <number>          端口号 (默认: 3000)
    --rate-limit <number>    每分钟最大请求数 (默认: 60)
    --window-ms <number>     限流时间窗口, 毫秒 (默认: 60000)
    --max-file-size <number> 最大上传文件大小, MB (默认: 10)
    --bandwidth-kbps <number> 上传带宽限制, KB/s, 0=不限 (默认: 0)

  预设配置:
    生产环境:  --rate-limit 30  --window-ms 60000  --max-file-size 5  --bandwidth-kbps 256
    开发环境:  --rate-limit 600 --window-ms 60000  --max-file-size 50 --bandwidth-kbps 0
    测试环境:  --rate-limit 5   --window-ms 10000  --max-file-size 2  --bandwidth-kbps 128

  示例:
    node index.js --rate-limit 30 --max-file-size 5
    node index.js --bandwidth-kbps 512 --rate-limit 100
`);
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  printHelp();
  process.exit(0);
}

let port = 3000;
const portIdx = args.indexOf('--port');
if (portIdx >= 0 && args[portIdx + 1]) port = parseInt(args[portIdx + 1]);

interactiveMode(port);
