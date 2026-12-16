# Deployment learning list

What to learn before and during the deployment of Siftmerit to AWS, in the order to follow. Written on 2026-12-16.

The aim is interview depth: for each idea, know what it is, why it exists, its trade-offs and what else could have been picked. Not how every line of a file is written. Claude writes the code and explains each idea again before the step that uses it.

About 25 hours in all: about 10 hours of the Udemy course and about 15 hours of other things.

## How to use this list

- Tick a box when a video or a topic is done.
- The parts are in the order to follow. Inside a part, the videos are in the order to watch them. That order jumps around the course in places.
- Each part says which deployment step it is needed for. Claude's advice: do Part 1, then steps 0 and 1, then Part 2, and so on. Learning all 25 hours first also works, but the early parts fade before they are used.
- **Watch the hands-on videos, and do not repeat them in the AWS account.** They create real servers that use up the credits, and a missed cleanup keeps using them. The deployment steps are the hands-on.
- **Do not follow "Route 53 - Registering a domain".** A domain is paid with real money.
- **Never click "Upgrade" in the AWS account.** It moves the account to the Paid plan, and that cannot be undone.
- The outside pages are the official guides of each tool. Their addresses were written from memory and not opened on the day this list was made.

## The deployment steps

These steps are a proposal and are not decided yet. They become tasks when the discussion is finished.

| Step | What is done in it |
|---|---|
| 0 | The app runs in production mode on the development machine: built, started, and stopped cleanly |
| 1 | Docker: one image for each part, all running together on the development machine |
| 2 | AWS base: a safe account, cost alarms, permissions, the network, a place for secrets |
| 3 | Running on AWS: the containers behind a load balancer, with HTTPS, a domain and Redis |
| 4 | The pipeline: every push is tested, built and deployed by itself |
| 5 | Security hardening: headers, a request limit, a firewall, scans |
| 6 | Monitoring: logs in one place, alarms, an uptime check |
| 7 | Scale and speed: more copies under load, a load test, a CDN |

## The course

"Ultimate AWS Certified Developer Associate 2027 DVA-C03" by Stephane Maarek on Udemy: 36 sections, 431 lectures, 29 hours 44 minutes. It is a course for a certificate exam, so a large part of it is about AWS's serverless services, which this deployment does not use. The lists below pick 130 of its lectures, a little under 10 hours.

Skipped completely: DynamoDB, API Gateway, SAM, CDK, Cognito, Step Functions, Amplify, Bedrock, Kiro, Elastic Beanstalk (apart from one lecture), the cleanup lectures and the exam preparation.

What the course does not teach: VPC gets only 20 minutes, Docker 5 minutes, and GitHub Actions, Terraform and the AWS firewall (WAF) are not in it. Claude explains these before the step that uses them.

---

## Part 1: The basics under everything (about 6 hours)

Needed for steps 0 and 1. Nothing here needs AWS.

### 1. Linux and networking basics (2 hours)

Why: a container is a Linux process on a network. Every later idea (a health check, a security group, a load balancer) is built from these.

Be able to explain:
- [ ] A process, a port, an environment variable and an exit code
- [ ] The stop signal (SIGTERM), and why a program should finish its work before it stops
- [ ] An IP address, a public and a private address, and a range written as `10.0.0.0/16`
- [ ] DNS: how a name becomes an address, and what an A record and a CNAME record are
- [ ] HTTPS: what a certificate proves
- [ ] What a load balancer does, and what a firewall does

Where: Cloudflare's Learning Center (cloudflare.com/learning) has a short page for each networking idea.

### 2. How an app should behave in production (1 hour)

Why: these rules are what makes an app safe to run as several copies that are replaced at any moment. Siftmerit already follows most of them.

Be able to explain:
- [ ] Why settings come from the environment and not from files
- [ ] Why a service keeps nothing in its own memory or on its own disk between requests
- [ ] Why logs are printed and not written to files
- [ ] The difference between building and running
- [ ] What a health check is

Where: 12factor.net.

### 3. Docker (3 hours)

Why: an image holds the app together with everything it needs, so it runs the same on the development machine, in the pipeline and on AWS.

Be able to explain:
- [ ] An image and a container
- [ ] What a Dockerfile is
- [ ] Layers, and why their order makes a build fast or slow
- [ ] A multi-stage build
- [ ] A registry and a tag
- [ ] How a container gets its ports and its settings
- [ ] Why a secret never goes into an image
- [ ] Docker Compose

Where: Docker's own "Get started" guide (docs.docker.com/get-started), and one course video:
- [ ] Docker Introduction (5:10)

---

## Part 2: AWS base (about 5 hours)

Needed for step 2.

### 4. Course videos (3 hours 15 minutes)

Introduction:
- [ ] AWS Cloud Overview - Regions & AZ (8:01)
- [ ] Tour of the AWS Console & Services in AWS (3:52)

IAM and the command-line tool:
- [ ] IAM Introduction: Users, Groups, Policies (3:22)
- [ ] IAM Users & Groups Hands On (6:23)
- [ ] IAM Policies (2:50)
- [ ] IAM Policies Hands On (8:01)
- [ ] IAM MFA Overview (4:10)
- [ ] IAM MFA Hands On (4:01)
- [ ] AWS Access Keys, CLI and SDK (4:03)
- [ ] AWS CLI Setup on Linux (1:30)
- [ ] AWS CLI Hands On (3:50)
- [ ] AWS CloudShell (3:53)
- [ ] IAM Roles for AWS Services (1:39)
- [ ] IAM Roles Hands On (2:05)
- [ ] IAM Security Tools (0:54)
- [ ] IAM Security Tools Hands On (2:23)
- [ ] IAM Best Practices (1:29)
- [ ] Shared Responsibility Model for IAM (1:31)
- [ ] IAM Summary (1:05)

EC2, the servers:
- [ ] AWS Budget Setup (5:05)
- [ ] EC2 Basics (3:32)
- [ ] Create an EC2 Instance with EC2 User Data to have a Website Hands On (13:48)
- [ ] EC2 Instance Types Basics (4:51)
- [ ] Security Groups & Classic Ports Overview (7:18)
- [ ] Security Groups Hands On (4:45)
- [ ] SSH Overview (2:47)
- [ ] How to SSH using Linux or Mac (7:05)
- [ ] EC2 Instance Connect (3:15)
- [ ] EC2 Instance Roles Demo (4:19)
- [ ] EC2 Instance Purchasing Options (3:57)

Storage of a server:
- [ ] EBS Overview (4:47)
- [ ] AMI Overview (2:45)

VPC, the network (it comes later in the course; watch it here):
- [ ] VPC Fundamentals - Section Introduction (1:19)
- [ ] VPC, Subnets, IGW and NAT (5:23)
- [ ] NACL & Security Groups (3:05)
- [ ] VPC Endpoints (2:11)
- [ ] VPC Endpoint Policies (6:39)
- [ ] VPC Cheat Sheet & Closing Comments (1:27)

S3, file storage:
- [ ] S3 Overview (5:30)
- [ ] S3 Hands On (7:29)
- [ ] S3 Security: Bucket Policy (5:03)
- [ ] S3 Versioning (1:13)

More of the command-line tool:
- [ ] AWS EC2 Instance Metadata (2:05)
- [ ] AWS CLI Profiles (3:07)
- [ ] AWS CLI with MFA (5:14)

CloudFormation, AWS's own tool for a setup written as code (the same idea as Terraform):
- [ ] CloudFormation - Overview (5:38)
- [ ] CloudFormation - Create Stack - Hands On (6:57)

### 5. Infrastructure as code with Terraform (2 hours)

Why: the whole AWS setup is written as files, so one command builds it and one command deletes it. That is what keeps the cost near zero between sittings, and it makes the setup the same every time. Terraform as the tool is Claude's recommendation and not decided yet.

Be able to explain:
- [ ] Why a setup is written as code and not clicked together in the console
- [ ] A provider and a resource
- [ ] The state file, and why it is kept in a shared place
- [ ] Plan, apply and destroy
- [ ] Variables and modules

Where: HashiCorp's "Get Started - AWS" tutorial (developer.hashicorp.com/terraform/tutorials/aws-get-started). Read it without running it: running it creates resources that use up credits.

---

## Part 3: Running on AWS (about 4 hours)

Needed for step 3.

### 6. Course videos

Load balancers and auto scaling:
- [ ] High Availability and Scalability (5:05)
- [ ] Elastic Load Balancing (ELB) Overview (6:15)
- [ ] Application Load Balancer (ALB) (5:49)
- [ ] Application Load Balancer (ALB) - Hands On - Part 1 (8:34)
- [ ] Application Load Balancer (ALB) - Hands On - Part 2 (5:37)
- [ ] Network Load Balancer (NLB) (3:24)
- [ ] Elastic Load Balancer - Sticky Sessions (5:51)
- [ ] Elastic Load Balancer - Cross Zone Load Balancing (5:53)
- [ ] Elastic Load Balancer - SSL Certificates (6:04)
- [ ] Elastic Load Balancer - SSL Certificates - Hands On (1:59)
- [ ] Elastic Load Balancer - Connection Draining (2:22)
- [ ] Auto Scaling Groups (ASG) Overview (4:42)
- [ ] Auto Scaling Groups Hands On (8:56)
- [ ] Auto Scaling Groups - Scaling Policies (4:23)
- [ ] Auto Scaling Groups - Scaling Policies Hands On (9:15)
- [ ] Auto Scaling Groups - Instance Refresh (1:36)

Databases and cache (Supabase stays the database; "Read Replicas vs Multi AZ" is a standard interview question on availability):
- [ ] Amazon RDS Overview (3:38)
- [ ] RDS Read Replicas vs Multi AZ (7:22)
- [ ] ElastiCache Overview (4:30)

Route 53, names:
- [ ] What is a DNS? (6:24)
- [ ] Route 53 Overview (6:18)
- [ ] Route 53 - Creating our first records (3:56)
- [ ] Route 53 - TTL (5:28)
- [ ] Route 53 CNAME vs Alias (7:00)
- [ ] Route 53 - Routing Policies (0:54)
- [ ] Route 53 Health Checks (1:39)

Containers on AWS (the whole section; "Docker Introduction" is already in Part 1):
- [ ] Amazon ECS (6:36)
- [ ] Creating ECS Cluster - Hands On (5:56)
- [ ] Creating ECS Service - Hands On (9:45)
- [ ] Amazon ECS - Auto Scaling (3:21)
- [ ] Amazon ECS - Rolling Updates (2:33)
- [ ] Amazon ECS - Solutions Architectures (3:09)
- [ ] Amazon ECS Task Definitions - Deep Dive (9:53)
- [ ] Amazon ECS Task Definitions - Hands On (6:15)
- [ ] Amazon ECS - Clean Up - Hands On (1:26)
- [ ] Amazon ECR (1:38)
- [ ] Amazon ECR - Hands On (5:43)
- [ ] Amazon ECR - Advanced (2:55)
- [ ] Amazon EKS (3:58)
- [ ] CloudWatch Container Insights (2:07)

Secrets and encryption:
- [ ] Encryption 101 (3:59)
- [ ] KMS Overview (5:52)
- [ ] SSM Parameter Store Overview (4:16)
- [ ] Secrets Manager - Overview (1:15)
- [ ] Secrets Manager - Hands On (5:48)
- [ ] SSM Parameter Store vs Secrets Manager (2:20)

Certificates for HTTPS:
- [ ] Amazon Certificate Manager (ACM) (1:29)
- [ ] Amazon Certificate Manager (ACM) Hands On (7:04)

---

## Part 4: The pipeline (about 3 hours)

Needed for step 4.

### 7. CI/CD with GitHub Actions (2 hours)

Why: a pipeline tests and deploys every change the same way, with no step done by hand and none forgotten.

Be able to explain:
- [ ] Continuous integration and continuous deployment
- [ ] A workflow, a trigger, a job, a step and a runner
- [ ] How secrets are kept
- [ ] Why an image is tagged with the commit it was built from
- [ ] How the pipeline signs in to AWS without a stored key (called OIDC)
- [ ] The ways to roll out a version (rolling, blue/green, canary), and how a rollback works

Where: GitHub's own "Understanding GitHub Actions" and its quickstart (docs.github.com/actions).

### 8. Course videos (1 hour)

- [ ] Introduction to CICD in AWS (4:53)
- [ ] CodePipeline Overview (6:36)
- [ ] CodeBuild Overview (4:18)
- [ ] CodeDeploy Overview (9:46)
- [ ] Beanstalk Deployment Modes (11:39). Beanstalk is not used, but this lecture explains the ways to roll out a new version.
- [ ] STS Overview (3:43)
- [ ] Advanced IAM (10:17)
- [ ] Granting a User Permissions to Pass a Role to an AWS Service (3:39). A pipeline that deploys to ECS fails without this permission.

---

## Part 5: Security (about 1.5 hours)

Needed for step 5.

### 9. Web and cloud security basics

Why: the app moves from one machine to the public internet, where anyone can send it requests.

Be able to explain:
- [ ] Least privilege
- [ ] Where secrets live, and how they are changed
- [ ] Security headers, a request limit and CORS
- [ ] Scanning libraries and images for known holes
- [ ] What a web firewall (WAF) blocks
- [ ] Why servers sit in a private network

Where: the OWASP Top 10 list (owasp.org/www-project-top-ten), and Cloudflare's page on WAF.

---

## Part 6: Monitoring (about 2 hours)

Needed for step 6.

### 10. Monitoring ideas (1 hour)

Why: on AWS nobody watches a terminal. Without logs in one place and alarms, a failure is found by a user.

Be able to explain:
- [ ] Logs, metrics and traces
- [ ] The four signals to watch: speed, traffic, errors, and how full the system is
- [ ] An alarm and a dashboard
- [ ] An uptime check
- [ ] Why every log line carries a request ID

Where: the chapter "Monitoring Distributed Systems" of Google's free SRE book (sre.google/sre-book).

### 11. Course videos (50 minutes)

- [ ] Monitoring Overview in AWS (2:45)
- [ ] CloudWatch Metrics (2:54)
- [ ] CloudWatch Custom Metrics (4:03)
- [ ] CloudWatch Logs (2:14)
- [ ] CloudWatch Logs - Structured Logging and Embedded Metric Format (2:34)
- [ ] CloudWatch Logs - Insights, S3 Export and Subscriptions (3:04)
- [ ] CloudWatch Logs - Hands On (8:50)
- [ ] CloudWatch Logs - Live Tail - Hands On (2:00)
- [ ] CloudWatch Logs - Metric Filters (1:12)
- [ ] CloudWatch Logs - Metric Filters Hands On (4:26)
- [ ] CloudWatch Alarms (3:28)
- [ ] CloudWatch Alarms Hands On (4:38)
- [ ] CloudWatch Synthetics (2:54)
- [ ] CloudTrail (4:47)
- [ ] CloudTrail vs CloudWatch vs X-Ray (1:18)

---

## Part 7: Scale and speed (about 1.5 hours)

Needed for step 7.

### 12. Scaling and performance ideas (1 hour)

Why: "it works for me" says nothing about a hundred users at once. A load test shows where it breaks, and auto scaling adds copies before it does.

Be able to explain:
- [ ] Scaling up and scaling out
- [ ] Why only a service that keeps nothing in memory can scale out
- [ ] What number triggers auto scaling, for an API and for a worker
- [ ] A load test
- [ ] The slowest 5% of requests (p95)
- [ ] What a CDN and a cache save

Where: k6's "Get started" pages (grafana.com/docs/k6).

### 13. Course videos (14 minutes)

- [ ] CloudFront - Overview (5:22)
- [ ] CloudFront - Caching & Caching Policies (3:24)
- [ ] CloudFront - Cache Invalidations (2:40)
- [ ] CloudFront - ALB/EC2 as an Origin (2:36)

---

## Part 8: For interviews, at any time (about 1.5 hours)

Not needed for a step. Each answers a "why did you not use ..." question.

### 14. Course videos (40 minutes)

- [ ] Introduction to Messaging (2:45)
- [ ] Amazon SQS - Standard Queues Overview (10:33). For "why BullMQ on Redis and not SQS?"
- [ ] Amazon SNS (4:18)
- [ ] SQS vs SNS vs Kinesis (3:00)
- [ ] Serverless Introduction (2:19)
- [ ] AWS Lambda Overview (7:08). For "why containers and not Lambda?"
- [ ] S3 Encryption (8:05)

### 15. Kubernetes, in outline only (45 minutes)

Be able to explain:
- [ ] What Kubernetes is
- [ ] Why a small team picks ECS over it

Where: "Amazon EKS" in Part 3 starts this; the overview page of kubernetes.io is enough for the rest.
