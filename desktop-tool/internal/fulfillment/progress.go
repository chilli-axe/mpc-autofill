package fulfillment

type Progress interface {
	SetState(stage, activity string)
	SetActivity(string)
	SetImageTotal(int)
	Downloaded()
	CompleteImage()
}
