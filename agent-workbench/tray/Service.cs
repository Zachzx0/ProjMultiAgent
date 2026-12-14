using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace AgentWorkbench
{
    internal sealed class Service : IDisposable
    {
        private const int RestartExitCode = 75;

        private Process child = new Process();

        private readonly Stopwatch startup = new Stopwatch();

        private readonly object outputLock = new object();

        private string firstLine;

        private string errors = "";

        private bool bStarted;

        private bool bDisposed;

        internal void Start()
        {

            if (bStarted)
            {
                return;
            }

            child.StartInfo = new ProcessStartInfo("node.exe", "dist/server/main.js --tray --restartable")
            {
                WorkingDirectory = Program.Root,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };

            child.OutputDataReceived += ReadAddress;
            child.ErrorDataReceived += ReadDiagnostic;
            child.Start();

            try
            {
                startup.Restart();
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
                bStarted = true;
            }
            catch
            {
                if (!child.HasExited)
                {
                    Stop();
                }

                throw;
            }
        }

        private void ReadAddress(object sender, DataReceivedEventArgs args)
        {

            lock (outputLock)
            {
                if (firstLine == null)
                {
                    firstLine = args.Data;
                }
            }
        }

        private void ReadDiagnostic(object sender, DataReceivedEventArgs args)
        {

            if (args.Data != null)
            {
                lock (outputLock)
                {
                    errors += args.Data + "\n";

                    if (errors.Length > 4096)
                    {
                        errors = errors.Substring(errors.Length - 4096);
                    }
                }
            }
        }

        internal string PollAddress()
        {

            string address = null;

            if (child.HasExited)
            {
                RestartAfterExit();
            }
            else
            {
                address = ReadCurrentAddress();
            }

            return address;
        }

        private void RestartAfterExit()
        {

            child.WaitForExit();

            // 只有已报告有效地址的后台可请求重启，启动失败不能触发重试循环。
            if (    child.ExitCode != RestartExitCode
                ||  firstLine == null
                ||  !ValidAddress(firstLine))
            {
                throw new InvalidOperationException("服务意外退出，退出码 " + child.ExitCode + "\n" + errors);
            }

            try
            {
                child.StandardInput.Close();
            }
            catch (IOException)
            {
                // The previous process has already closed its end of the pipe.
            }

            child.Dispose();
            bStarted = false;

            firstLine = null;
            errors = "";
            child = new Process();
            Start();
        }

        private string ReadCurrentAddress()
        {

            string address;

            lock (outputLock)
            {
                address = firstLine;
            }

            if (address != null)
            {
                if (!ValidAddress(address))
                {
                    throw new InvalidOperationException("服务未返回有效的本地地址。");
                }
            }
            else if (startup.Elapsed.TotalSeconds > 30)
            {
                lock (outputLock)
                {
                    throw new TimeoutException("服务启动超时。\n" + errors);
                }
            }

            return address;
        }

        private static bool ValidAddress(string address)
        {

            Match match = Regex.Match(address, @"\Ahttp://127\.0\.0\.1:([1-9][0-9]{0,4})/\z");
            bool bValid = match.Success;

            if (bValid)
            {
                bValid = int.Parse(match.Groups[1].Value) <= 65535;
            }

            return bValid;
        }

        private void Stop()
        {

            try
            {
                child.StandardInput.WriteLine("stop");
                child.StandardInput.Close();
            }
            catch (IOException)
            {
                // The service may have closed its pipe between the exit check and the write.
            }

            if (!child.WaitForExit(8000))
            {
                try
                {
                    child.Kill();
                }
                catch (InvalidOperationException)
                {
                    if (!child.HasExited)
                    {
                        throw;
                    }
                }

                if (!child.WaitForExit(2000))
                {
                    throw new TimeoutException("强制停止后服务进程仍未退出，PID " + child.Id);
                }
            }
        }

        public void Dispose()
        {

            if (bDisposed)
            {
                return;
            }

            if (bStarted)
            {
                if (!child.HasExited)
                {
                    Stop();
                }

                bStarted = false;
            }

            child.Dispose();
            bDisposed = true;
        }
    }
}
