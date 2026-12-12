using System;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace AgentWorkbench
{
    internal static class Program
    {
        internal const string Title = "Agent Workbench";

        internal static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;

        [STAThread]
        private static int Main(string[] args)
        {

            bool bSilent = Array.IndexOf(args, "--no-browser") >= 0;
            int result = 0;

            try
            {
                Application.EnableVisualStyles();
                RunInstance(bSilent);
            }
            catch (Exception error)
            {
                ReportFailure(error.Message, bSilent);
                result = 1;
            }

            return result;
        }

        private static void RunInstance(bool bSilent)
        {

            string id = InstallationId();
            string name = @"Local\AgentWorkbench-" + WindowsIdentity.GetCurrent().User.Value + "-" + id;

            using (Mutex owner = new Mutex(false, name + "-owner"))
            using (EventWaitHandle request = new EventWaitHandle(false, EventResetMode.AutoReset, name))
            using (EventWaitHandle active = new EventWaitHandle(false, EventResetMode.ManualReset, name + "-active"))
            {
                if (AcquireOrNotify(owner, request, active, bSilent))
                {
                    try
                    {
                        using (Service service = new Service())
                        {
                            service.Start();

                            using (Tray tray = new Tray(service, request, active, id, bSilent))
                            {
                                tray.Run();
                            }
                        }
                    }
                    finally
                    {
                        owner.ReleaseMutex();
                    }
                }
            }
        }

        private static bool AcquireOrNotify(Mutex owner, EventWaitHandle request, EventWaitHandle active, bool bSilent)
        {

            bool bOwner;

            try
            {
                bOwner = owner.WaitOne(0);

                if (!bOwner)
                {
                    if (!bSilent)
                    {
                        request.Set();
                    }

                    // Wait for a new UI tick or take ownership once the retiring service has stopped.
                    active.Reset();
                    int signal = WaitHandle.WaitAny(new WaitHandle[] { owner, active }, 15000);

                    if (signal == WaitHandle.WaitTimeout)
                    {
                        throw new TimeoutException("已有托盘未响应，请检查服务状态。");
                    }

                    bOwner = signal == 0;
                }
            }
            catch (AbandonedMutexException)
            {
                bOwner = true;
            }

            return bOwner;
        }

        private static string InstallationId()
        {

            byte[] location = Encoding.UTF8.GetBytes(Root.ToUpperInvariant());
            string id;

            using (SHA256 hash = SHA256.Create())
            {
                id = BitConverter.ToString(hash.ComputeHash(location), 0, 12).Replace("-", "");
            }

            return id;
        }

        private static void ReportFailure(string message, bool bSilent)
        {

            try
            {
                string directory = Path.Combine(Root, "Saved");
                Directory.CreateDirectory(directory);
                File.WriteAllText(Path.Combine(directory, "tray.log"), DateTime.Now.ToString("s") + " " + message);
            }
            catch (Exception error)
            {
                message += "\n写入 Saved/tray.log 失败\n" + error.Message;
                bSilent = false;
            }

            if (!bSilent)
            {
                MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    internal sealed class LoginStartup
    {
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

        private readonly string valueName;

        private readonly string command = "\"" + Application.ExecutablePath + "\" --no-browser";

        internal LoginStartup(string id)
        {

            valueName = "AgentWorkbench-" + id;
        }

        internal bool IsEnabled()
        {

            object value = Registry.GetValue(@"HKEY_CURRENT_USER\" + RunKey, valueName, null);

            return string.Equals(value as string, command, StringComparison.OrdinalIgnoreCase);
        }

        internal void SetEnabled(bool bEnabled)
        {

            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                if (bEnabled)
                {
                    key.SetValue(valueName, command);
                }
                else
                {
                    key.DeleteValue(valueName, false);
                }
            }
        }
    }
}
