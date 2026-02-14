# Installing libpcap (Required for masscan)

## Ubuntu/Debian

```bash
sudo apt-get update
sudo apt-get install libpcap-dev
```

Or if that doesn't work:
```bash
sudo apt-get install libpcap0.8-dev
```

## CentOS/RHEL/Fedora

```bash
sudo yum install libpcap-devel
# or
sudo dnf install libpcap-devel
```

## macOS

```bash
brew install libpcap
```

## Installing masscan from source (recommended)

After installing libpcap:

```bash
# Install dependencies
sudo apt-get install git gcc make libpcap-dev

# Clone and build masscan
git clone https://github.com/robertdavidgraham/masscan
cd masscan
make
sudo make install

# Verify installation
masscan --version
```

## Windows

Download pre-built binary from:
https://github.com/robertdavidgraham/masscan/releases

Or use WSL (Windows Subsystem for Linux) and follow Ubuntu instructions.

## Test if masscan works

```bash
sudo masscan 127.0.0.1 -p 80
```

If you see version info, it's working!

## Troubleshooting

If you get "libpcap not found" error:

```bash
# Find where libpcap is installed
ldconfig -p | grep pcap

# If not found, you may need to:
sudo ldconfig
```

## Docker (Alternative)

If you can't install masscan on your system, use Docker:

```bash
docker run --rm -it --network=host --privileged masscan:latest 0.0.0.0/0 -p25565 --rate=1000
```