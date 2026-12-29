@echo off
rem Arranca o CafeGest (Docker) e espera que a aplicacao esteja pronta; no fim mostra o endereco.
rem Se mudou WEB_PORT no .env, mude tambem a linha abaixo.
set PORTA=8080
chcp 65001 >nul
cd /d "%~dp0"
echo A arrancar o CafeGest...
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo Nao foi possivel arrancar. O Docker Desktop esta aberto?
  pause
  exit /b 1
)
echo.
echo A espera que a aplicacao fique pronta (base de dados e dados iniciais)...
set /a n=0
:espera
curl.exe -s http://localhost:%PORTA%/api/health | findstr /c:"\"ready\":true" >nul && goto pronto
set /a n+=1
if %n% geq 120 (
  echo.
  echo Esta a demorar demasiado. Veja os registos com: docker compose logs backend
  pause
  exit /b 1
)
timeout /t 2 /nobreak >nul
goto espera
:pronto
echo.
echo ================================================
echo   CafeGest pronto: abra http://localhost:%PORTA%
echo ================================================
echo.
pause
