variable "region" {
  description = "AWS region. Mumbai keeps client data in India."
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "domain" {
  description = "Public hostname, for example app.example.in"
  type        = string
}

variable "certificate_arn" {
  description = "ACM certificate for the domain, in the same region"
  type        = string
}

variable "allowed_cidrs" {
  description = "Who may reach the load balancer. Narrow this for a private demo."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "image_tag" {
  description = "Tag of the image pushed to the ECR repository"
  type        = string
}

variable "desired_count" {
  description = "Running copies of the app. Keep 1 until the rate limiter and idempotency store move to Redis."
  type        = number
  default     = 1
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "multi_az" {
  type    = bool
  default = true
}

variable "audit_retention_years" {
  description = "How long anchored checkpoints cannot be changed or deleted"
  type        = number
  default     = 5
}

variable "temporal_address" {
  description = "Temporal Cloud or self-hosted frontend, host:port. Blank runs onboarding on the database engine alone."
  type        = string
  default     = ""
}

variable "temporal_namespace" {
  type    = string
  default = "default"
}

variable "llm_base_url" {
  description = "OpenAI-compatible vLLM endpoint inside this VPC, for example http://10.40.10.50:8000/v1"
  type        = string
  default     = ""
}

variable "llm_model" {
  type    = string
  default = "meta-llama/Llama-3.3-70B-Instruct"
}

variable "embedding_model" {
  type    = string
  default = "nomic-ai/nomic-embed-text-v1.5"
}
