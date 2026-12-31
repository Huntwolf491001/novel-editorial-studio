using System;
using System.Diagnostics;
using System.IO;
using System.Text;

class MoshuLauncher
{
    [STAThread]
    static int Main(string[] args)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string coreExe = Path.Combine(baseDir, "moshu-core.exe");
        if (!File.Exists(coreExe))
        {
            return 2;
        }

        StringBuilder sb = new StringBuilder("--no-sandbox --disable-gpu --disable-gpu-compositing --disable-quic --disable-features=AsyncDns,ThirdPartyStoragePartitioning,TrackingProtection3pcd --lang=zh-CN");
        if (args != null && args.Length > 0)
        {
            foreach (string a in args)
            {
                sb.Append(' ');
                if (a.Contains(" ") || a.Contains("\""))
                {
                    sb.Append('"').Append(a.Replace("\"", "\\\"")).Append('"');
                }
                else
                {
                    sb.Append(a);
                }
            }
        }

        bool isSmoke = Environment.GetEnvironmentVariable("NOVEL_STUDIO_SMOKE") == "1";
        ProcessStartInfo psi = new ProcessStartInfo
        {
            FileName = coreExe,
            Arguments = sb.ToString(),
            WorkingDirectory = baseDir,
            UseShellExecute = false,
            CreateNoWindow = true,
        };

        if (isSmoke)
        {
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            using (Process p = Process.Start(psi))
            {
                string stdout = p.StandardOutput.ReadToEnd();
                string stderr = p.StandardError.ReadToEnd();
                p.WaitForExit();
                if (!string.IsNullOrEmpty(stdout)) Console.Out.Write(stdout);
                if (!string.IsNullOrEmpty(stderr)) Console.Error.Write(stderr);
                return p.ExitCode;
            }
        }
        else
        {
            Process.Start(psi);
            return 0;
        }
    }
}
