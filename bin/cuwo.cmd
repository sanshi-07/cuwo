@echo off
setlocal
rem Windows cmd / PowerShell shim for the bash CLI.
rem On a stock cmd, "bash" resolves to C:\Windows\System32\bash.exe (the WSL
rem stub) rather than Git Bash, so find Git Bash explicitly.

set "BASH=%CUWO_BASH%"
if not defined BASH call :find_bash
if not defined BASH (
  echo [cuwo] Git Bash not found. Install Git for Windows, or set CUWO_BASH to bash.exe. 1>&2
  exit /b 1
)

"%BASH%" "%~dp0cuwo" %*
exit /b %ERRORLEVEL%

:find_bash
rem 1) derive from git.exe on PATH: <Git>\cmd\git.exe -> <Git>\bin\bash.exe
for /f "delims=" %%G in ('where.exe git 2^>nul') do (
  for %%B in ("%%~dpG..\bin\bash.exe" "%%~dpG..\usr\bin\bash.exe") do (
    if not defined BASH if exist "%%~fB" set "BASH=%%~fB"
  )
)
rem 2) common install locations
if not defined BASH if exist "%ProgramFiles%\Git\bin\bash.exe" set "BASH=%ProgramFiles%\Git\bin\bash.exe"
if not defined BASH if exist "%ProgramFiles(x86)%\Git\bin\bash.exe" set "BASH=%ProgramFiles(x86)%\Git\bin\bash.exe"
if not defined BASH if exist "%LocalAppData%\Programs\Git\bin\bash.exe" set "BASH=%LocalAppData%\Programs\Git\bin\bash.exe"
exit /b 0