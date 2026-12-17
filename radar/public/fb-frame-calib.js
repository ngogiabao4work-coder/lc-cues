'use strict';
// Kích thước ban đầu từ yêu cầu. Giữ null đến khi đối chiếu ảnh chụp trên máy thật.
const FB_CALIB = {
  mobile:{width:390,fontSize:15,lineHeight:20,seeMoreLines:null,seeMoreChars:null,blankLines:'giữ',imgGap:2,onePortraitMax:4/5},
  desktop:{width:680,fontSize:15,lineHeight:20,seeMoreLines:null,seeMoreChars:null,blankLines:'giữ',imgGap:4,onePortraitMax:4/5},
  tileRatio:1, leadRatio:2, maxVisible:5, padding:16, avatar:40, debounce:300,
  updated:null,from:null
};
if(typeof module!=='undefined')module.exports=FB_CALIB;
