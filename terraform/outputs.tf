output "instance_id" {
  description = "EC2 instance ID"
  value       = aws_instance.server.id
}

output "public_ip" {
  description = "Public IPv4 address of the EC2 instance"
  value       = aws_instance.server.public_ip
}

output "ssh_command" {
  description = "SSH command to connect to the server"
  value       = "ssh -i ~/.ssh/nexu-ed25519 ubuntu@${aws_instance.server.public_ip}"
}

output "security_group_id" {
  description = "Security Group ID attached to the EC2 instance"
  value       = aws_security_group.app.id
}
