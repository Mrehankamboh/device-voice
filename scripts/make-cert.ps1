$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
$cert = New-SelfSignedCertificate -DnsName $req.dns -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(2) -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.1")
$secure = ConvertTo-SecureString -String $req.password -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $req.pfx -Password $secure | Out-Null
Export-Certificate -Cert $cert -FilePath $req.cer | Out-Null
