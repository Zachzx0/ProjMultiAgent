using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

internal static class ConsoleProbe
{
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetConsoleWindow();

    private static void Main(string[] args)
    {

        string log = Assembly.GetExecutingAssembly().Location + ".log";
        File.AppendAllText(log, string.Join(" ", args) + " " + GetConsoleWindow().ToInt64() + Environment.NewLine);

        if (args[0] == "--version")
        {
            Console.WriteLine("probe 1.0");
        }
        else if (args[0] == "--help")
        {
            Console.WriteLine("--model");
        }
        else
        {
            string prompt = Console.In.ReadToEnd().Trim();
            Guid marker = Guid.Parse(prompt.Substring(prompt.LastIndexOf(' ') + 1));
            Console.WriteLine("{{\"model\":\"probe\",\"text\":\"{0}\"}}", marker);
        }
    }
}
