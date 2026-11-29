# ecs exec lets an operator open a tunnel through the running task, for example to
# reach the private database during a move between clouds. the task role only
# allows the session channel the exec agent needs.
data "aws_iam_policy_document" "task" {
  statement {
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role" "task" {
  name               = "${local.name}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_trust.json
}

resource "aws_iam_role_policy" "task" {
  name   = "exec-channel"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task.json
}
