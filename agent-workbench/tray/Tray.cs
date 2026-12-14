using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace AgentWorkbench
{
    internal sealed class Tray : ApplicationContext
    {
        private readonly Service service;

        private readonly EventWaitHandle request;

        private readonly EventWaitHandle active;

        private readonly LoginStartup login;

        private readonly ContextMenuStrip menu = new ContextMenuStrip();

        private readonly ToolStripMenuItem open = new ToolStripMenuItem("打开工作台");

        private readonly ToolStripMenuItem status = new ToolStripMenuItem("状态 · 正在启动");

        private readonly ToolStripMenuItem autoStart = new ToolStripMenuItem("登录后自动启动");

        private readonly Icon logo = TrayLogo.Draw();

        private readonly NotifyIcon icon = new NotifyIcon();

        private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();

        private bool bOpenPending;

        private bool bDisposed;

        private string address;

        private Exception failure;

        internal Tray(Service service, EventWaitHandle request, EventWaitHandle active, string id, bool bSilent)
        {

            this.service = service;
            this.request = request;
            this.active = active;
            bOpenPending = !bSilent;
            login = new LoginStartup(id);

            open.Click += OpenWorkbench;
            status.Enabled = false;
            autoStart.Checked = login.IsEnabled();
            autoStart.Click += ToggleStartup;
            menu.Items.Add(open);
            menu.Items.Add(status);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(autoStart);
            menu.Items.Add("停止服务", null, StopService);

            icon.Icon = logo;
            icon.ContextMenuStrip = menu;
            icon.Text = Program.Title + " · 正在启动";
            icon.DoubleClick += OpenWorkbench;
            icon.Visible = true;

            timer.Interval = 300;
            timer.Tick += RefreshService;
            timer.Start();
        }

        internal void Run()
        {

            Application.Run(this);

            if (failure != null)
            {
                throw failure;
            }
        }

        private void RefreshService(object sender, EventArgs args)
        {

            try
            {
                string current = service.PollAddress();
                active.Set();

                if (request.WaitOne(0))
                {
                    bOpenPending = true;
                }

                if (current != address)
                {
                    address = current;

                    if (address == null)
                    {
                        status.Text = "状态 · 正在重启";
                        icon.Text = Program.Title + " · 正在重启";
                    }
                    else
                    {
                        status.Text = "状态 · 运行中  " + address;
                        icon.Text = Program.Title + " · 运行中";
                    }
                }

                if (bOpenPending)
                {
                    if (address != null)
                    {
                        LaunchBrowser();
                    }
                }
            }
            catch (Exception error)
            {
                failure = error;
                ExitThread();
            }
        }

        private void OpenWorkbench(object sender, EventArgs args)
        {

            bOpenPending = true;
        }

        private void LaunchBrowser()
        {

            bOpenPending = false;

            try
            {
                Process.Start(new ProcessStartInfo(address) { UseShellExecute = true });
            }
            catch (Exception error)
            {
                MessageBox.Show("请在浏览器中打开 " + address + "\n" + error.Message, Program.Title);
            }
        }

        private void ToggleStartup(object sender, EventArgs args)
        {

            try
            {
                login.SetEnabled(!autoStart.Checked);
                autoStart.Checked = login.IsEnabled();
            }
            catch (Exception error)
            {
                MessageBox.Show("无法更改登录启动设置。\n" + error.Message, Program.Title);
            }
        }

        private void StopService(object sender, EventArgs args)
        {

            timer.Stop();
            ExitThread();
        }

        protected override void Dispose(bool bDisposing)
        {

            if (bDisposed)
            {
                return;
            }

            if (bDisposing)
            {
                timer.Dispose();
                icon.Visible = false;
                icon.Dispose();
                menu.Dispose();
                logo.Dispose();
            }

            base.Dispose(bDisposing);
            bDisposed = bDisposing;
        }
    }

    internal static class TrayLogo
    {
        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr handle);

        internal static Icon Draw()
        {

            Icon result;

            using (Bitmap bitmap = new Bitmap(32, 32))
            using (Graphics canvas = Graphics.FromImage(bitmap))
            using (Pen pen = new Pen(Color.White, 3))
            using (Brush purple = new SolidBrush(Color.FromArgb(109, 73, 220)))
            {
                canvas.SmoothingMode = SmoothingMode.AntiAlias;
                canvas.FillEllipse(purple, 0, 0, 32, 32);
                canvas.DrawLine(pen, 11, 9, 11, 23);
                canvas.DrawBezier(pen, 11, 20, 13, 14, 22, 20, 22, 10);
                canvas.FillEllipse(Brushes.White, 8, 6, 6, 6);
                canvas.FillEllipse(Brushes.White, 8, 20, 6, 6);
                canvas.FillEllipse(Brushes.White, 19, 7, 6, 6);

                IntPtr handle = bitmap.GetHicon();

                try
                {
                    result = (Icon)Icon.FromHandle(handle).Clone();
                }
                finally
                {
                    DestroyIcon(handle);
                }
            }

            return result;
        }
    }
}
