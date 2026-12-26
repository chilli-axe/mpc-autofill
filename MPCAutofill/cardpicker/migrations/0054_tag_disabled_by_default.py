from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("cardpicker", "0053_merge_downloadcount_browse")]

    operations = [
        migrations.RenameField(
            model_name="tag",
            old_name="is_enabled_by_default",
            new_name="is_disabled_by_default",
        ),
        migrations.AlterField(
            model_name="tag",
            name="is_disabled_by_default",
            field=models.BooleanField(default=False),
        ),
        migrations.RunSQL(
            "UPDATE cardpicker_tag SET is_disabled_by_default = NOT is_disabled_by_default",
            reverse_sql="UPDATE cardpicker_tag SET is_disabled_by_default = NOT is_disabled_by_default",
        ),
    ]
