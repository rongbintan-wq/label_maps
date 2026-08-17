import paramiko

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)

local_remote = [
    ("C:/Users/Administrator/label_maps/frontend/src/vite-env.d.ts",
     "/opt/label_maps/frontend/src/vite-env.d.ts"),
    ("C:/Users/Administrator/label_maps/frontend/src/views/Login.vue",
     "/opt/label_maps/frontend/src/views/Login.vue"),
    ("C:/Users/Administrator/label_maps/frontend/src/components/FolderTree.vue",
     "/opt/label_maps/frontend/src/components/FolderTree.vue"),
    ("C:/Users/Administrator/label_maps/frontend/src/views/MapView.vue",
     "/opt/label_maps/frontend/src/views/MapView.vue"),
]

sftp = c.open_sftp()
for local, remote in local_remote:
    sftp.put(local, remote)
    print(f">>> uploaded {local} -> {remote}")
sftp.close()

def run(cmd, timeout=600):
    print(f">>> {cmd}")
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode(errors='replace')
    err = stderr.read().decode(errors='replace')
    rc = stdout.channel.recv_exit_status()
    if out.strip():
        print(out)
    if err.strip():
        print("[ERR]", err[-3000:])
    print(f"[rc={rc}]")
    return rc

rc = run("cd /opt/label_maps/frontend && npm run build", timeout=600)
run("ls -la /opt/label_maps/frontend/dist && test -f /opt/label_maps/frontend/dist/index.html && echo BUILD_OK || echo BUILD_MISSING")

c.close()
print('VALIDATE_BUILD_DONE rc=%d' % rc)
