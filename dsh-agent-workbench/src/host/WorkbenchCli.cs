using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace AgentWorkbench
{
    // DSH 持有整个进程树。这个无界面的入口只负责让目标进程在创建时不分配控制台。
    internal static class WorkbenchCli
    {
        private const uint CreateNoWindow = 0x08000000;

        private const uint UseStandardHandles = 0x00000100;

        private const uint UseShowWindow = 0x00000001;

        private const uint InheritHandle = 1;

        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInfo
        {
            internal int Size;

            internal IntPtr Reserved;

            internal IntPtr Desktop;

            internal IntPtr Title;

            internal uint X, Y, Width, Height, Columns, Rows, Fill, Flags;

            internal ushort ShowWindow, ReservedBytes;

            internal IntPtr ReservedData;

            internal IntPtr Input, Output, Error;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInfo
        {
            internal IntPtr Process, Thread;

            internal uint ProcessId, ThreadId;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetStdHandle(int stream);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern bool CreateProcessW(
            string executable, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity,
            bool bInheritHandles, uint flags, IntPtr environment, IntPtr directory,
            ref StartupInfo startup, out ProcessInfo child);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetExitCodeProcess(IntPtr process, out int code);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);

        private static IntPtr StandardPipe(int stream)
        {

            IntPtr handle = GetStdHandle(stream);

            if (!SetHandleInformation(handle, InheritHandle, InheritHandle))
            {
                throw new Win32Exception();
            }

            return handle;
        }

        private static int Run(string executable)
        {

            // 宿主已按 Windows 参数规则完成转义。仅去掉本启动器的文件名，原样传递其余参数。
            string line = Environment.CommandLine.TrimStart();
            int end = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');

            if (end <= 0)
            {
                throw new Win32Exception(87);
            }

            var command = new StringBuilder(line.Substring(end).TrimStart());
            var startup = new StartupInfo
            {
                Size = Marshal.SizeOf(typeof(StartupInfo)),
                Flags = UseStandardHandles | UseShowWindow,
                ShowWindow = 0,
                Input = StandardPipe(-10),
                Output = StandardPipe(-11),
                Error = StandardPipe(-12)
            };
            ProcessInfo child;

            // 直接继承宿主的三条管道、工作目录和过滤后的环境，不经命令解释器或文本转码。
            if (!CreateProcessW(executable, command, IntPtr.Zero, IntPtr.Zero, true, CreateNoWindow,
                IntPtr.Zero, IntPtr.Zero, ref startup, out child))
            {
                throw new Win32Exception();
            }

            CloseHandle(child.Thread);
            int code;

            try
            {
                if (WaitForSingleObject(child.Process, uint.MaxValue) != 0)
                {
                    throw new Win32Exception();
                }

                if (!GetExitCodeProcess(child.Process, out code))
                {
                    throw new Win32Exception();
                }
            }
            finally
            {
                CloseHandle(child.Process);
            }

            return code;
        }

        private static int Main(string[] args)
        {

            int result = 1;

            try
            {
                if (args.Length > 0)
                {
                    result = Run(args[0]);
                }
            }
            catch (Win32Exception failure)
            {
                Console.Error.WriteLine("Workbench CLI launch failed (Win32 {0})", failure.NativeErrorCode);
            }

            return result;
        }
    }
}
