import paramiko

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.WarningPolicy())
c.connect(hostname='14.116.152.222', port=22, username='root',
          key_filename='C:/Users/Administrator/.ssh/tianyi_cloud', timeout=15)

def probe(url):
    print(f">>> probe {url}")
    stdin, stdout, stderr = c.exec_command(
        f"curl -sI --max-time 15 {url} -o /dev/null -w 'HTTP_%{{http_code}}\\n' 2>&1; echo rc=$?",
        timeout=20)
    out = stdout.read().decode(errors='replace')
    print(out.strip())
    return out

for u in [
    "https://registry-1.docker.io/v2/",
    "https://docker.m.daocloud.io/v2/",
    "https://hub-mirror.c.163.com/v2/",
    "https://docker.mirrors.ustc.edu.cn/v2/",
    "https://mirror.ccs.tencentyun.com/v2/",
    "https://dockerhub.icu/v2/",
    "https://docker.1panel.live/v2/",
]:
    probe(u)

c.close()
print('PROBE_DONE')
