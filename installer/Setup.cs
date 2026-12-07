using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Setup
{
    private const string AppName = "FreebuffForT3";
    private const string PayloadResource = "payload.zip";
    private const string LogoResource = "logo.png";

    private static readonly Color Bg = ColorTranslator.FromHtml("#f1f8ed");
    private static readonly Color Accent = ColorTranslator.FromHtml("#36452f");
    private static readonly Color AccentLight = ColorTranslator.FromHtml("#4a5f3f");
    private static readonly Color AccentHover = ColorTranslator.FromHtml("#2a3524");
    private static readonly Color TextColor = ColorTranslator.FromHtml("#2a3524");
    private static readonly Color Muted = ColorTranslator.FromHtml("#5a6b50");
    private static readonly Color Surface = Color.White;
    private static readonly Color Border = ColorTranslator.FromHtml("#c7d9bc");
    private static readonly Color ConsoleBg = ColorTranslator.FromHtml("#1f2a1a");
    private static readonly Color ConsoleFg = ColorTranslator.FromHtml("#dce8d4");

    private static Form window;
    private static TextBox t3Field;
    private static TextBox bridgeField;
    private static TextBox logField;
    private static Button installButton;
    private static Button verifyButton;
    private static Button removeButton;
    private static CheckBox startBox;
    private static ProgressBar progress;
    private static Image logoImage;
    private static Timer spinnerTimer;
    private static int spinnerFrame;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        LoadLogo();
        BuildWindow();
        Application.Run(window);
    }

    private static void LoadLogo()
    {
        try
        {
            var assembly = Assembly.GetExecutingAssembly();
            using (var stream = assembly.GetManifestResourceStream(LogoResource))
            {
                if (stream != null) logoImage = Image.FromStream(stream);
            }
        }
        catch
        {
            logoImage = null;
        }
    }

    private static void BuildWindow()
    {
        window = new Form();
        window.Text = "Freebuff for T3 Code";
        window.ClientSize = new Size(820, 700);
        window.FormBorderStyle = FormBorderStyle.FixedSingle;
        window.MaximizeBox = false;
        window.StartPosition = FormStartPosition.CenterScreen;
        window.Font = new Font("Segoe UI", 9.5f);
        window.BackColor = Bg;
        window.ForeColor = TextColor;

        // Gradient header.
        var header = new Panel();
        header.Location = new Point(0, 0);
        header.Size = new Size(820, 118);
        header.Paint += (s, e) =>
        {
            using (var brush = new LinearGradientBrush(header.ClientRectangle, Accent, AccentLight, 30f))
                e.Graphics.FillRectangle(brush, header.ClientRectangle);
        };
        window.Controls.Add(header);

        if (logoImage != null)
        {
            var logo = new PictureBox();
            logo.Image = logoImage;
            logo.SizeMode = PictureBoxSizeMode.Zoom;
            logo.Location = new Point(30, 24);
            logo.Size = new Size(72, 72);
            logo.BackColor = Color.Transparent;
            header.Controls.Add(logo);
        }

        var title = new Label();
        title.Text = "Freebuff for T3 Code";
        title.Font = new Font("Segoe UI Semibold", 19f);
        title.ForeColor = Color.White;
        title.BackColor = Color.Transparent;
        title.AutoSize = true;
        title.Location = new Point(116, 22);
        header.Controls.Add(title);

        var subtitle = new Label();
        subtitle.Text = "Adds Freebuff as a provider  \u2014  its models, reasoning levels, and your daily hours.";
        subtitle.Font = new Font("Segoe UI", 10f);
        subtitle.ForeColor = ColorTranslator.FromHtml("#dce8d4");
        subtitle.BackColor = Color.Transparent;
        subtitle.AutoSize = true;
        subtitle.Location = new Point(118, 62);
        header.Controls.Add(subtitle);

        var badge = new Label();
        badge.Text = "v0.3.0  \u00b7  self-contained";
        badge.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
        badge.ForeColor = ColorTranslator.FromHtml("#dce8d4");
        badge.BackColor = Color.Transparent;
        badge.AutoSize = true;
        badge.Location = new Point(118, 86);
        header.Controls.Add(badge);

        int y = 136;

        // Card panel.
        var card = new Panel();
        card.BackColor = Surface;
        card.Location = new Point(24, y);
        card.Size = new Size(772, 230);
        card.Paint += (s, e) =>
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = RoundedRect(card.ClientRectangle, 12))
            using (var pen = new Pen(Border, 1f))
            {
                e.Graphics.DrawPath(pen, path);
            }
        };
        window.Controls.Add(card);

        int cy = 18;
        Button t3Browse;
        AddField(card, "Where is T3 Code installed?", cy, out t3Field, out t3Browse);
        t3Browse.Click += (sender, args) => BrowseForFolder(t3Field);
        cy += 72;

        Button bridgeBrowse;
        AddField(card, "Where should the Freebuff bridge live?", cy, out bridgeField, out bridgeBrowse);
        bridgeBrowse.Click += (sender, args) => BrowseForFolder(bridgeField);
        cy += 72;

        var bridgeNote = new Label();
        bridgeNote.Text = "Keep this outside T3 Code's folder so updates cannot remove it. The Freebuff logo and T3 patch are embedded in this installer.";
        bridgeNote.ForeColor = Muted;
        bridgeNote.Font = new Font("Segoe UI", 8.5f);
        bridgeNote.AutoSize = false;
        bridgeNote.Size = new Size(724, 28);
        bridgeNote.Location = new Point(24, cy);
        card.Controls.Add(bridgeNote);

        y += 246;

        startBox = new CheckBox();
        startBox.Text = "Start T3 Code when this finishes";
        startBox.AutoSize = true;
        startBox.Checked = true;
        startBox.ForeColor = TextColor;
        startBox.Font = new Font("Segoe UI", 9.5f);
        startBox.Location = new Point(24, y);
        window.Controls.Add(startBox);
        y += 30;

        installButton = AddButton("Install Freebuff", 24, y, 170, true);
        installButton.Click += (sender, args) => Run("install", new string[0]);
        verifyButton = AddButton("Check install", 206, y, 130, false);
        verifyButton.Click += (sender, args) => Run("verify", new string[] { "--verify" });
        removeButton = AddButton("Remove provider", 348, y, 150, false);
        removeButton.Click += (sender, args) => Run("remove", new string[] { "--uninstall" });
        y += 46;

        // Marquee progress bar.
        progress = new ProgressBar();
        progress.Style = ProgressBarStyle.Marquee;
        progress.MarqueeAnimationSpeed = 0;
        progress.Location = new Point(24, y);
        progress.Size = new Size(772, 6);
        progress.ForeColor = Accent;
        progress.BackColor = Border;
        window.Controls.Add(progress);
        y += 16;

        // Console log.
        logField = new TextBox();
        logField.Multiline = true;
        logField.ReadOnly = true;
        logField.ScrollBars = ScrollBars.Vertical;
        logField.BackColor = ConsoleBg;
        logField.ForeColor = ConsoleFg;
        logField.BorderStyle = BorderStyle.None;
        logField.Font = new Font("Consolas", 9f);
        logField.Location = new Point(24, y);
        logField.Size = new Size(772, 700 - y - 40);
        window.Controls.Add(logField);

        // Footer.
        var footer = new Label();
        footer.Text = "Freebuff for T3 Code  \u00b7  bridge + patch + logo embedded  \u00b7  updates cannot remove it";
        footer.Font = new Font("Segoe UI", 8f);
        footer.ForeColor = Muted;
        footer.AutoSize = true;
        footer.Location = new Point(24, 700 - 26);
        window.Controls.Add(footer);

        bridgeField.Text = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            AppName);
        var detected = DetectT3();
        if (detected != null) t3Field.Text = detected;
        else t3Field.Text = "";

        Note("Ready. Choose the folders, then Install Freebuff.");
    }

    private static void AddField(Panel parent, string label, int y, out TextBox field, out Button browse)
    {
        var caption = new Label();
        caption.Text = label;
        caption.AutoSize = true;
        caption.ForeColor = TextColor;
        caption.Font = new Font("Segoe UI Semibold", 9f);
        caption.Location = new Point(24, y);
        parent.Controls.Add(caption);

        field = new TextBox();
        field.Location = new Point(24, y + 22);
        field.Size = new Size(620, 28);
        field.BackColor = Surface;
        field.ForeColor = TextColor;
        field.BorderStyle = BorderStyle.FixedSingle;
        field.Font = new Font("Segoe UI", 9.5f);
        parent.Controls.Add(field);

        browse = new Button();
        browse.Text = "Browse\u2026";
        browse.Location = new Point(656, y + 21);
        browse.Size = new Size(92, 30);
        browse.FlatStyle = FlatStyle.Flat;
        browse.FlatAppearance.BorderSize = 1;
        browse.FlatAppearance.BorderColor = Border;
        browse.BackColor = Surface;
        browse.ForeColor = Accent;
        browse.Font = new Font("Segoe UI", 9f);
        browse.Cursor = Cursors.Hand;
        parent.Controls.Add(browse);
    }

    private static Button AddButton(string text, int x, int y, int width, bool primary)
    {
        var button = new Button();
        button.Text = text;
        button.Location = new Point(x, y);
        button.Size = new Size(width, 36);
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderSize = 0;
        button.Font = new Font("Segoe UI Semibold", 9.5f);
        button.Cursor = Cursors.Hand;
        if (primary)
        {
            button.BackColor = Accent;
            button.ForeColor = Color.White;
            button.FlatAppearance.MouseOverBackColor = AccentHover;
        }
        else
        {
            button.BackColor = Surface;
            button.ForeColor = Accent;
            button.FlatAppearance.BorderSize = 1;
            button.FlatAppearance.BorderColor = Border;
            button.FlatAppearance.MouseOverBackColor = Bg;
        }
        window.Controls.Add(button);
        return button;
    }

    private static GraphicsPath RoundedRect(Rectangle bounds, int radius)
    {
        var path = new GraphicsPath();
        int d = radius * 2;
        path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
        path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
        path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static void BrowseForFolder(TextBox target)
    {
        using (var dialog = new FolderBrowserDialog())
        {
            dialog.Description = "Choose a folder";
            if (Directory.Exists(target.Text)) dialog.SelectedPath = target.Text;
            if (dialog.ShowDialog(window) == DialogResult.OK) target.Text = dialog.SelectedPath;
        }
    }

    private static string DetectT3Source()
    {
        var candidates = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "t3code"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "projects", "t3code"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "src", "t3code"),
        };
        foreach (var candidate in candidates)
        {
            if (Directory.Exists(Path.Combine(candidate, "apps", "web", "public"))) return candidate;
        }
        return null;
    }

    private static string DetectT3()
    {
        foreach (var process in Process.GetProcesses())
        {
            try
            {
                if (process.ProcessName.IndexOf("T3 Code", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    var file = process.MainModule.FileName;
                    if (!string.IsNullOrEmpty(file)) return Path.GetDirectoryName(file);
                }
            }
            catch
            {
            }
        }
        var roots = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs"),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
        };
        foreach (var root in roots)
        {
            try
            {
                if (!Directory.Exists(root)) continue;
                foreach (var file in Directory.GetFiles(root, "T3 Code*.exe", SearchOption.AllDirectories))
                {
                    return Path.GetDirectoryName(file);
                }
            }
            catch
            {
            }
        }
        return null;
    }

    private static bool T3Running()
    {
        foreach (var process in Process.GetProcesses())
        {
            try
            {
                if (process.ProcessName.IndexOf("T3 Code", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            }
            catch
            {
            }
        }
        return false;
    }

    private static void Run(string action, string[] extra)
    {
        var t3 = t3Field.Text.Trim();
        var bridge = bridgeField.Text.Trim();
        if (bridge.Length == 0)
        {
            Note("Choose a folder for the Freebuff bridge first.");
            return;
        }
        if (action == "install" && t3.Length > 0 && !Directory.Exists(t3))
        {
            Note("That T3 Code folder does not exist. Fix it, or clear it and install anyway.");
            return;
        }
        if (action == "install" && T3Running())
        {
            var answer = MessageBox.Show(
                window,
                "T3 Code is running. It writes its own settings when it quits, which can undo this install.\n\nClose T3 Code, then click Install again. Install anyway?",
                "T3 Code is running",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning);
            if (answer != DialogResult.Yes) return;
        }

        var node = FindNode();
        if (node == null)
        {
            Note("Node.js was not found. Install Node.js 20 or newer from https://nodejs.org, then try again.");
            return;
        }

        SetBusy(true);
        logField.Clear();
        StartSpinner();
        Note(action == "install" ? "Installing\u2026" : action == "verify" ? "Checking\u2026" : "Removing\u2026");

        Task.Run(() =>
        {
            try
            {
                if (action == "install") Extract(bridge);
                var arguments = new System.Text.StringBuilder();
                arguments.Append(Quote(Path.Combine(bridge, "scripts", "install.mjs")));
                arguments.Append(" --dir ").Append(Quote(bridge));
                if (t3.Length > 0) arguments.Append(" --t3 ").Append(Quote(t3));
                // The logo patch is embedded in this installer. If a T3 source
                // checkout is sitting in a usual spot, apply it automatically.
                var autoSource = DetectT3Source();
                if (autoSource != null) arguments.Append(" --patch-t3 ").Append(Quote(autoSource));
                foreach (var argument in extra) arguments.Append(' ').Append(argument);
                var code = RunNode(node, arguments.ToString(), line => Note(line));
                if (code == 0 && action == "verify")
                {
                    Note("");
                    Note("Running bridge doctor...");
                    var doctorArgs = Quote(Path.Combine(bridge, "bin", "freebuff-acp.mjs")) + " --doctor";
                    RunNode(node, doctorArgs, line => Note(line));
                }
                window.Invoke((MethodInvoker)delegate
                {
                    StopSpinner();
                    SetBusy(false);
                    if (code != 0)
                    {
                        Note("That did not finish. Read the messages above.");
                        return;
                    }
                    if (action == "install")
                    {
                        Note("");
                        Note("Freebuff is installed. Restart T3 Code if it is open, then pick Freebuff in the model picker.");
                        if (startBox.Checked && t3.Length > 0 && !T3Running()) StartT3(t3);
                        // Close the window automatically once install succeeds.
                        var closeTimer = new Timer();
                        closeTimer.Interval = 1500;
                        closeTimer.Tick += (s, e) => { closeTimer.Stop(); closeTimer.Dispose(); window.Close(); };
                        closeTimer.Start();
                    }
                    else if (action == "verify")
                    {
                        Note("Checked.");
                    }
                    else
                    {
                        Note("The provider is removed. The bridge folder is still there.");
                    }
                });
            }
            catch (Exception error)
            {
                window.Invoke((MethodInvoker)delegate
                {
                    StopSpinner();
                    SetBusy(false);
                    Note("Failed: " + error.Message);
                });
            }
        });
    }

    private static void StartSpinner()
    {
        spinnerFrame = 0;
        progress.MarqueeAnimationSpeed = 30;
        spinnerTimer = new Timer();
        spinnerTimer.Interval = 120;
        spinnerTimer.Tick += (s, e) =>
        {
            spinnerFrame = (spinnerFrame + 1) % 4;
            var dots = new string('.', spinnerFrame + 1);
            // Keep the last log line animated by rewriting is not safe; just pulse the bar.
        };
        spinnerTimer.Start();
    }

    private static void StopSpinner()
    {
        if (spinnerTimer != null)
        {
            spinnerTimer.Stop();
            spinnerTimer.Dispose();
            spinnerTimer = null;
        }
        progress.MarqueeAnimationSpeed = 0;
    }

    private static void StartT3(string folder)
    {
        try
        {
            var executable = FindT3Executable(folder);
            if (executable == null)
            {
                Note("T3 Code was not found in " + folder + ", so it was not started.");
                return;
            }
            Process.Start(new ProcessStartInfo(executable) { WorkingDirectory = folder, UseShellExecute = true });
            Note("Started " + Path.GetFileName(executable) + ".");
        }
        catch (Exception error)
        {
            Note("Could not start T3 Code: " + error.Message);
        }
    }

    private static string FindT3Executable(string folder)
    {
        if (File.Exists(folder)) return folder;
        try
        {
            var direct = Directory.GetFiles(folder, "T3 Code*.exe", SearchOption.TopDirectoryOnly);
            if (direct.Length > 0) return direct[0];
            var nested = Directory.GetFiles(folder, "T3 Code*.exe", SearchOption.AllDirectories);
            if (nested.Length > 0) return nested[0];
        }
        catch
        {
        }
        return null;
    }

    private static void Extract(string target)
    {
        var assembly = Assembly.GetExecutingAssembly();
        using (var stream = assembly.GetManifestResourceStream(PayloadResource))
        {
            if (stream == null) throw new InvalidOperationException("This setup file is damaged: no payload.");
            Directory.CreateDirectory(target);
            var archivePath = Path.Combine(Path.GetTempPath(), AppName + "-payload.zip");
            using (var file = File.Create(archivePath)) stream.CopyTo(file);
            foreach (var directory in new[] { "bin", "src", "scripts", "patches" })
            {
                var existing = Path.Combine(target, directory);
                if (Directory.Exists(existing)) Directory.Delete(existing, true);
            }
            using (var archive = ZipFile.OpenRead(archivePath))
            {
                foreach (var entry in archive.Entries)
                {
                    var file = Path.Combine(target, entry.FullName.Replace('/', Path.DirectorySeparatorChar));
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(file);
                        continue;
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    entry.ExtractToFile(file, true);
                }
            }
            File.Delete(archivePath);
        }
    }

    private static string FindNode()
    {
        var candidates = new System.Collections.Generic.List<string>();
        foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? string.Empty).Split(Path.PathSeparator))
        {
            if (string.IsNullOrWhiteSpace(directory)) continue;
            candidates.Add(Path.Combine(directory.Trim(), "node.exe"));
        }
        candidates.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"));
        foreach (var candidate in candidates)
        {
            try
            {
                if (File.Exists(candidate)) return candidate;
            }
            catch
            {
            }
        }
        return null;
    }

    private static int RunNode(string node, string arguments, Action<string> onLine)
    {
        var start = new ProcessStartInfo(node)
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        };
        start.Arguments = arguments;
        using (var process = Process.Start(start))
        {
            process.OutputDataReceived += (sender, line) =>
            {
                if (line.Data != null) onLine(line.Data);
            };
            process.ErrorDataReceived += (sender, line) =>
            {
                if (line.Data != null) onLine(line.Data);
            };
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            process.WaitForExit();
            return process.ExitCode;
        }
    }

    private static string Quote(string value)
    {
        return value.IndexOf(' ') >= 0 ? "\"" + value.Replace("\"", "\\\"") + "\"" : value;
    }

    private static void SetBusy(bool busy)
    {
        installButton.Enabled = !busy;
        verifyButton.Enabled = !busy;
        removeButton.Enabled = !busy;
        t3Field.Enabled = !busy;
        bridgeField.Enabled = !busy;
        startBox.Enabled = !busy;
        if (busy) progress.MarqueeAnimationSpeed = 30;
        else progress.MarqueeAnimationSpeed = 0;
    }

    private static void Note(string message)
    {
        if (window.InvokeRequired)
        {
            window.Invoke((MethodInvoker)delegate { Note(message); });
            return;
        }
        logField.AppendText(message + Environment.NewLine);
        logField.SelectionStart = logField.TextLength;
        logField.ScrollToCaret();
    }
}
