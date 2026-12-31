import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

// 仅在生产构建注入 CSP（dev 不注入，避免与 Vite HMR 的 ws 连接/注入样式冲突）。
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'";
function prodCsp(): Plugin {
  return {
    name: 'inject-prod-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '</title>',
        `</title>\n  <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}

// 渲染进程（settings + recorder 两个入口）的 Vite 构建配置。
// base 必须用相对路径，Electron 生产环境通过 file:// 加载产物。
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), prodCsp()],
  build: {
    outDir: 'dist',
    license: true,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        settings: resolve(__dirname, 'src/settings/index.html'),
        recorder: resolve(__dirname, 'src/recorder/index.html'),
      },
    },
  },
  server: {
    // 端口被占用时自动顺延（dev.mjs 会把真实地址传给 Electron），不再硬失败
    port: 5173,
  },
});
