variable "aws_region" {
  description = "AWS region for the NEXU ServerRescue EC2 host"
  type        = string
  default     = "ap-south-1"
}

variable "project_name" {
  description = "Prefix used for resource naming and tags"
  type        = string
  default     = "nexu-serverrescue"
}

variable "instance_type" {
  description = "EC2 instance type (t3.small gives 2 GiB RAM for MongoDB + Docker)"
  type        = string
  default     = "t3.small"
}

variable "root_volume_gb" {
  description = "Root gp3 EBS volume size in GiB"
  type        = number
  default     = 20
}

variable "admin_cidr" {
  description = "Your public IPv4 address in CIDR format (/32) allowed for SSH"
  type        = string
}

variable "ssh_public_key_path" {
  description = "Path to the local SSH public key uploaded to AWS"
  type        = string
  default     = "~/.ssh/nexu-ed25519.pub"
}
