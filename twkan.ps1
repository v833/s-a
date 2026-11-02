param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Arguments
)

$PythonExe = "C:\Users\25073\AppData\Local\Programs\Python\Python313\python.exe"
if (-not (Test-Path $PythonExe)) {
    $PythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($PythonCmd) {
        $PythonExe = $PythonCmd.Source
    } else {
        Write-Error "未找到 Python 解释器，请检查 Python 安装路径。"
        exit 1
    }
}

$ScriptPath = Join-Path $PSScriptRoot "twkan_cli.py"
& $PythonExe -u $ScriptPath @Arguments
