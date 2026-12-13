using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace DadbanGateService
{
    public class DadbanServiceHost : ServiceBase
    {
        private Process _nodeProcess;
        private volatile bool _stopping;
        private Thread _supervisorThread;
        private string _nodePath;
        private string _appRoot;
        private string _logDir;

        public DadbanServiceHost()
        {
            ServiceName = "DadbanGateKioskService";
            CanStop = true;
            CanShutdown = true;
            AutoLog = true;
        }

        protected override void OnStart(string[] args)
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string targetFile = Path.Combine(exeDir, "service-target.txt");
            if (!File.Exists(targetFile))
            {
                throw new FileNotFoundException("Missing service-target.txt next to DadbanGateServiceHost.exe", targetFile);
            }

            string[] lines = File.ReadAllLines(targetFile, Encoding.UTF8);
            if (lines.Length < 2)
            {
                throw new InvalidOperationException("service-target.txt must contain node.exe path on line 1 and app root on line 2.");
            }

            _nodePath = lines[0].Trim();
            _appRoot = lines[1].Trim();
            _logDir = Path.Combine(_appRoot, "windows", "logs");
            Directory.CreateDirectory(_logDir);

            _stopping = false;
            _supervisorThread = new Thread(SuperviseLoop) { IsBackground = true };
            _supervisorThread.Start();
        }

        private void SuperviseLoop()
        {
            string serverScript = Path.Combine(_appRoot, "dist-server", "server.mjs");
            while (!_stopping)
            {
                try
                {
                    if (!File.Exists(serverScript))
                    {
                        AppendLog("service-stderr.log", "Server bundle not found: " + serverScript);
                        Thread.Sleep(5000);
                        continue;
                    }

                    var psi = new ProcessStartInfo
                    {
                        FileName = _nodePath,
                        Arguments = "\"" + serverScript + "\" --prod",
                        WorkingDirectory = _appRoot,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8,
                        StandardErrorEncoding = Encoding.UTF8
                    };
                    psi.EnvironmentVariables["NODE_ENV"] = "production";
                    psi.EnvironmentVariables["DADBAN_APP_ROOT"] = _appRoot;

                    _nodeProcess = new Process { StartInfo = psi };
                    _nodeProcess.OutputDataReceived += (s, e) =>
                    {
                        if (!string.IsNullOrEmpty(e.Data)) AppendLog("service-stdout.log", e.Data);
                    };
                    _nodeProcess.ErrorDataReceived += (s, e) =>
                    {
                        if (!string.IsNullOrEmpty(e.Data)) AppendLog("service-stderr.log", e.Data);
                    };

                    _nodeProcess.Start();
                    _nodeProcess.BeginOutputReadLine();
                    _nodeProcess.BeginErrorReadLine();
                    _nodeProcess.WaitForExit();

                    if (!_stopping)
                    {
                        AppendLog("service-stderr.log", "Node server exited unexpectedly with code " + _nodeProcess.ExitCode + ". Restarting in 3s...");
                        Thread.Sleep(3000);
                    }
                }
                catch (Exception ex)
                {
                    AppendLog("service-stderr.log", "Supervisor error: " + ex.Message);
                    if (!_stopping) Thread.Sleep(5000);
                }
            }
        }

        protected override void OnStop()
        {
            StopChildProcess();
        }

        protected override void OnShutdown()
        {
            StopChildProcess();
        }

        private void StopChildProcess()
        {
            _stopping = true;
            try
            {
                if (_nodeProcess != null && !_nodeProcess.HasExited)
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = "taskkill",
                            Arguments = "/PID " + _nodeProcess.Id + " /T /F",
                            CreateNoWindow = true,
                            UseShellExecute = false
                        })?.WaitForExit(3000);
                    }
                    catch
                    {
                        _nodeProcess.Kill();
                    }
                }
            }
            catch
            {
                // Ignore errors during shutdown cleanup
            }
        }

        private readonly object _logLock = new object();

        private void AppendLog(string fileName, string line)
        {
            try
            {
                lock (_logLock)
                {
                    string path = Path.Combine(_logDir, fileName);
                    if (File.Exists(path) && new FileInfo(path).Length > 5 * 1024 * 1024)
                    {
                        string backup = path + ".old";
                        if (File.Exists(backup)) File.Delete(backup);
                        File.Move(path, backup);
                    }
                    File.AppendAllText(path, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + line + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch
            {
                // Never crash service due to log IO
            }
        }

        public static void Main()
        {
            Run(new ServiceBase[] { new DadbanServiceHost() });
        }
    }
}
