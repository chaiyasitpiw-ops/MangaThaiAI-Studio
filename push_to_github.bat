@echo off
setlocal
chcp 65001 >nul
title MangaThaiAI-Studio - GitHub Pages
cd /d "%~dp0" || goto :failed

git branch --show-current | findstr /x "main" >nul
if errorlevel 1 (
    echo Please switch to the main branch before publishing.
    goto :failed
)

echo Checking changes for GitHub...
git status --short || goto :failed
git add -A || goto :failed
git diff --cached --quiet
if errorlevel 2 goto :failed
if errorlevel 1 (
    git commit -m "Update MangaThaiAI-Studio" || goto :failed
)

git push origin main || goto :failed
echo GitHub main is up to date.
echo Check GitHub Actions for the Pages deployment status.
echo https://github.com/chaiyasitpiw-ops/MangaThaiAI-Studio/actions/workflows/deploy_pages.yml
echo https://chaiyasitpiw-ops.github.io/MangaThaiAI-Studio/
pause
exit /b 0

:failed
echo Update failed. Check the Git output above.
pause
exit /b 1
