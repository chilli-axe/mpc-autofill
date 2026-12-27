from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("cardpicker", "0055_browse_tags")]

    operations = [
        migrations.AddField(
            model_name="card",
            name="deactivated_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
