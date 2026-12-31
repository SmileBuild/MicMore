param([Parameter(Mandatory=$true)][string]$CommandFile)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
function Emit($value) { [Console]::WriteLine(($value | ConvertTo-Json -Compress)) }
$window = New-Object Windows.Window
$window.Title = 'MicMore Windows acceptance - temporary test window'
$window.Width = 720; $window.Height = 390
$window.WindowStartupLocation = 'CenterScreen'
$window.ShowActivated = $true
$window.Topmost = $true
$panel = New-Object Windows.Controls.StackPanel
$panel.Margin = '24'
$label = New-Object Windows.Controls.TextBlock
$label.Text = 'Activate this test window to run the isolated text input checks.'
$label.TextWrapping = 'Wrap'; $label.Margin = '0,0,0,16'
$box = New-Object Windows.Controls.TextBox
$box.Text = 'alpha bravo charlie'; $box.AcceptsReturn = $true
$box.FontSize = 20; $box.Height = 115
$panel.Children.Add($label) | Out-Null
$panel.Children.Add($box) | Out-Null
$status = New-Object Windows.Controls.TextBlock
$status.Margin = '0,20,0,12'; $status.TextWrapping = 'Wrap'
$panel.Children.Add($status) | Out-Null
$button = New-Object Windows.Controls.Button
$button.Content = 'Finish / close'; $button.Height = 32
$button.Add_Click({ $window.Close() })
$panel.Children.Add($button) | Out-Null
$window.Content = $panel
$window.Add_PreviewKeyDown({ param($sender, $event)
  Emit @{ event='window-key'; key=$event.Key.ToString(); systemKey=$event.SystemKey.ToString() }
})
$script:oldClipboard = $null; $script:lastClipboard = $null
$script:lastId = ''
$window.Add_ContentRendered({
  $window.Activate() | Out-Null
  $window.Topmost = $false
  $box.Focus() | Out-Null; $box.Select(0,5)
  $handle = (New-Object Windows.Interop.WindowInteropHelper($window)).Handle.ToInt64().ToString()
  Emit @{ event='ready'; hwnd=$handle; pid=$PID.ToString() }
})
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(100)
$timer.Add_Tick({
  if (!(Test-Path $CommandFile)) { return }
  try { $command = Get-Content -Raw -Encoding UTF8 $CommandFile | ConvertFrom-Json } catch { return }
  if (!$command.id -or $command.id -eq $script:lastId) { return }
  $script:lastId = $command.id
  try {
    switch ($command.action) {
      'focus' { $window.Activate() | Out-Null; $box.Focus() | Out-Null }
      'select' { $box.Focus() | Out-Null; $box.Select([int]$command.start,[int]$command.length) }
      'text' { $box.Text = [string]$command.text; $box.Select(0,5) }
      'readonly' { $box.IsReadOnly = [bool]$command.value }
      'clipboard' {
        if ($null -eq $script:lastClipboard) {
          $script:oldClipboard = New-Object Windows.DataObject
          $data = [Windows.Clipboard]::GetDataObject()
          if ($data) { foreach ($format in $data.GetFormats($false)) { try { $script:oldClipboard.SetData($format,$data.GetData($format,$false)) } catch {} } }
        }
        $script:lastClipboard = [string]$command.text
        [Windows.Clipboard]::SetText($script:lastClipboard)
      }
      'status' { $label.Text = [string]$command.message; $status.Text = [string]$command.status }
      'close' { $window.Close() }
    }
    Emit @{ event='response'; id=$command.id; text=$box.Text; ok=$true }
  } catch { Emit @{ event='response'; id=$command.id; ok=$false } }
})
$timer.Start()
try { $window.ShowDialog() | Out-Null }
finally {
  $timer.Stop()
  if ($null -ne $script:lastClipboard -and [Windows.Clipboard]::ContainsText() -and [Windows.Clipboard]::GetText() -eq $script:lastClipboard) {
    try { [Windows.Clipboard]::SetDataObject($script:oldClipboard,$true) } catch {}
  }
  Emit @{ event='closed' }
}
