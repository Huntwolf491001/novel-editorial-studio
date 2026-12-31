import { createStudioHttpServer } from './http.mjs';

const preferredPort = Number(process.env.NOVEL_STUDIO_PORT || 17890);
const server = createStudioHttpServer({ preferredPort });

server
  .start()
  .then((meta) => {
    console.log(`墨枢 · 小说编审工作台（本地 Web 模式）已启动：`);
    console.log(`  地址：${meta.url}`);
    console.log(`  Gemini 网页桥接端口：${meta.port}`);
    console.log(`  桥接配对 Token：${meta.pairingToken}`);
    console.log(`按 Ctrl+C 停止服务。`);
  })
  .catch((err) => {
    console.error('启动失败：', err?.message || err);
    process.exit(1);
  });

const shutdown = async () => {
  await server.close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
