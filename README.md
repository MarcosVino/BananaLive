# BananaLive & BananaDesk

Aplicativo Windows portátil em arquivo único (`~1.4 MB`) + Web App em **[marcosvino.github.io/BananaLive](https://marcosvino.github.io/BananaLive/)** para compartilhamento de tela e som estéreo P2P sem eco do Discord, servidores estilo Discord e acesso remoto ao próprio PC (**BananaDesk**).

---

## Como Usar

* **Site e Web App (PC e celular):** https://marcosvino.github.io/BananaLive/ (`/app/` para abrir direto o Web App).
* **Executável portátil Windows:** baixe `BananaLive.exe` em [Releases](https://github.com/MarcosVino/BananaLive/releases/latest) (ou `BananaLive.zip` caso o Discord bloqueie `.exe`).

---

## Como Recompilar

Na raiz do projeto, execute no PowerShell:

```powershell
.\scripts\build-portable.ps1
```

O script compila a interface (`ui/`), embute todos os arquivos web em memória (`src/native/embedded_assets.h`), gera `dist\BananaLive.exe` e `dist\BananaLive.zip` em C++20 estático e atualiza automaticamente o SHA-256 em `site\version.json`.
